/**
 * Questions through the app (MCP resolve_question / resolve_group / undo_rule semantics, plus
 * dismiss): one answer, a group answer by option (with the representative it was read from) and by
 * custom action, Undo, and the refusals. Each test seeds its own user.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { deleteTestUsers, testSql } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { INSTANT, appApi, auditRows, errorCode, field, items, text, tickingClock } from './kit.ts';
import type { Api, Reply } from './kit.ts';
import { API_START, seedRichUser } from './seed.ts';
import type { Seeded } from './seed.ts';

interface Setup {
  seeded: Seeded;
  api: Api;
}

/** The single question asking about a merchant. */
function single(queue: Reply, merchant: string): unknown {
  const found = items(queue, 'singles').find((q) => String(field(q, 'prompt')).includes(merchant));
  if (found === undefined) throw new Error(`no single question about ${merchant}`);
  return found;
}

function group(queue: Reply, label: string): unknown {
  const found = items(queue, 'groups').find((g) => field(g, 'label') === label);
  if (found === undefined) throw new Error(`no group ${label}`);
  return found;
}

async function readQueue(s: Setup): Promise<Reply> {
  return s.api.call(s.seeded.user, 'GET', '/v1/questions', { query: { limit: '200' } });
}

function ref(s: Setup, name: string): string {
  const value = s.seeded.refs[name];
  if (value === undefined) throw new Error(`no ref ${name}`);
  return value;
}

async function status(questionId: string): Promise<string> {
  const [row] = await testSql()<
    { status: string }[]
  >`select status from nett.questions where id = ${questionId}`;
  return row?.status ?? 'missing';
}

describe('questions through the app API', () => {
  const users: TestUser[] = [];

  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function setup(label: string): Promise<Setup> {
    const seeded = await seedRichUser(label);
    users.push(seeded.user);
    return { seeded, api: await appApi({ now: tickingClock(API_START) }) };
  }

  it('answers one question with its best option and saves a rule', async () => {
    const s = await setup('app-q-one');
    const question = single(await readQueue(s), 'SAMPLE FASHION');
    const id = text(question, 'id');
    const reply = await s.api.call(s.seeded.user, 'POST', `/v1/questions/${id}/answer`, {
      body: { optionId: text(question, 'bestOptionId'), saveAsRule: true },
    });
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({
      questionId: id,
      autoResolvedQuestionIds: [],
    });
    await expect(status(id)).resolves.toBe('answered');
    const rows = await auditRows(s.seeded.user, (r) => [r.action, r.outcome, r.target_id, r.detail]);
    expect(rows).toStrictEqual([['app.resolve_question', 'ok', id, { autoResolved: 0 }]]);
  });

  it('answers with a custom action; answering again is a conflict', async () => {
    const s = await setup('app-q-custom');
    const id = text(single(await readQueue(s), 'SAMPLE STORE'), 'id');
    const body = { custom: { type: 'categorize', categoryId: ref(s, 'category:groceries') } };
    const first = await s.api.call(s.seeded.user, 'POST', `/v1/questions/${id}/answer`, { body });
    expect(first.status).toBe(200);
    const again = await s.api.call(s.seeded.user, 'POST', `/v1/questions/${id}/answer`, { body });
    expect(`${again.status} ${errorCode(again)}`).toBe('409 conflict');
  });

  it('refuses an answer with both or neither of optionId and custom, and an unknown question', async () => {
    const s = await setup('app-q-bad');
    const id = text(single(await readQueue(s), 'SAMPLE BOOKSHOP'), 'id');
    const replies = await Promise.all([
      s.api.call(s.seeded.user, 'POST', `/v1/questions/${id}/answer`, { body: {} }),
      s.api.call(s.seeded.user, 'POST', `/v1/questions/${id}/answer`, {
        body: {
          optionId: 'a',
          custom: { type: 'categorize', categoryId: ref(s, 'category:groceries') },
        },
      }),
      s.api.call(s.seeded.user, 'POST', `/v1/questions/${crypto.randomUUID()}/answer`, {
        body: { optionId: 'a' },
      }),
    ]);
    expect(replies.map((r) => `${r.status} ${errorCode(r)}`)).toStrictEqual([
      '400 invalid_input',
      '400 invalid_input',
      '404 not_found',
    ]);
    await expect(status(id)).resolves.toBe('open');
  });

  it('files a whole group by the option read from its representative, audited once with the count', async () => {
    const s = await setup('app-q-group');
    const cafe = group(await readQueue(s), 'SAMPLE CAFE');
    const reply = await s.api.call(s.seeded.user, 'POST', '/v1/question-groups/answer', {
      body: {
        groupKey: text(cafe, 'key'),
        questionId: text(cafe, 'representativeQuestionId'),
        answer: { optionId: text(cafe, 'bestOptionId') },
      },
    });
    expect(reply.status).toBe(200);
    expect(items(reply, 'resolvedQuestionIds')).toHaveLength(4);
    expect(reply.body).toMatchObject({ groupKey: text(cafe, 'key') });
    const rows = await auditRows(s.seeded.user, (r) => [r.action, r.target_type, r.detail]);
    expect(rows).toStrictEqual([['app.resolve_group', 'rule', { count: 4 }]]);
  });

  it('files a group by a custom action; then Undo sends every member back to review', async () => {
    const s = await setup('app-q-group-undo');
    const market = group(await readQueue(s), 'SAMPLE SUPERMARKET');
    const answered = await s.api.call(s.seeded.user, 'POST', '/v1/question-groups/answer', {
      body: {
        groupKey: text(market, 'key'),
        answer: {
          custom: { type: 'categorize', categoryId: ref(s, 'category:groceries') },
          saveAsRule: true,
        },
      },
    });
    const ruleId = text(answered, 'rule', 'id');
    const undone = await s.api.call(s.seeded.user, 'POST', `/v1/rules/${ruleId}/undo`);
    expect(undone.status).toBe(200);
    expect(undone.body).toMatchObject({ ruleId });
    expect(items(undone, 'revertedTransactionIds')).toHaveLength(2);
    const rows = await auditRows(s.seeded.user, (r) => [r.action, r.target_id, r.detail]);
    expect(rows).toStrictEqual([
      ['app.resolve_group', ruleId, { count: 2 }],
      ['app.undo_rule', ruleId, { reverted: 2 }],
    ]);
  });

  it('refuses group answers that cannot teach a rule, the flat MCP shape and an unknown key', async () => {
    const s = await setup('app-q-group-bad');
    const cafe = group(await readQueue(s), 'SAMPLE CAFE');
    const key = text(cafe, 'key');
    const custom = { type: 'categorize', categoryId: ref(s, 'category:eating-out') };
    const replies = await Promise.all([
      s.api.call(s.seeded.user, 'POST', '/v1/question-groups/answer', {
        body: { groupKey: key, answer: { custom, saveAsRule: false } },
      }),
      s.api.call(s.seeded.user, 'POST', '/v1/question-groups/answer', { body: { groupKey: key, custom } }),
      s.api.call(s.seeded.user, 'POST', '/v1/question-groups/answer', {
        body: { groupKey: key, answer: { optionId: 'a' } },
      }),
      s.api.call(s.seeded.user, 'POST', '/v1/question-groups/answer', {
        body: { groupKey: 'm:debit:NOBODY AT ALL', answer: { custom } },
      }),
    ]);
    expect(replies.map((r) => `${r.status} ${errorCode(r)}`)).toStrictEqual([
      '400 invalid_input',
      '400 invalid_input',
      '400 invalid_input',
      '404 not_found',
    ]);
  });

  it('undoes a typed rule (reverting what it filed); an unknown rule is not found', async () => {
    const s = await setup('app-q-undo');
    const ruleId = ref(s, 'rule:rides');
    const undone = await s.api.call(s.seeded.user, 'POST', `/v1/rules/${ruleId}/undo`);
    expect(undone.body).toMatchObject({ ruleId });
    expect(items(undone, 'revertedTransactionIds')).toHaveLength(1);
    const rules = await s.api.call(s.seeded.user, 'GET', '/v1/rules');
    const rule = items(rules, 'rules').find((r) => field(r, 'id') === ruleId);
    expect(rule).toMatchObject({ id: ruleId, active: false });
    expect(text(rule, 'undoneAt')).toMatch(INSTANT);
    const unknown = await s.api.call(s.seeded.user, 'POST', `/v1/rules/${crypto.randomUUID()}/undo`);
    expect(errorCode(unknown)).toBe('not_found');
  });

  it('dismisses a question (204, again 204); an answered one cannot be dismissed (409)', async () => {
    const s = await setup('app-q-dismiss');
    const q = await readQueue(s);
    const games = text(single(q, 'SAMPLEGAMES'), 'id');
    const first = await s.api.call(s.seeded.user, 'POST', `/v1/questions/${games}/dismiss`);
    const second = await s.api.call(s.seeded.user, 'POST', `/v1/questions/${games}/dismiss`);
    expect([first.status, second.status]).toStrictEqual([204, 204]);
    await expect(status(games)).resolves.toBe('dismissed');
    const host = single(q, 'EXAMPLEHOST');
    await s.api.call(s.seeded.user, 'POST', `/v1/questions/${text(host, 'id')}/answer`, {
      body: { optionId: text(host, 'bestOptionId') },
    });
    const late = await s.api.call(s.seeded.user, 'POST', `/v1/questions/${text(host, 'id')}/dismiss`);
    expect(`${late.status} ${errorCode(late)}`).toBe('409 conflict');
  });
});
