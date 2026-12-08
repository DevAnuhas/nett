/**
 * GET /v1/questions/:id (review.getQuestion): one open question as its QuestionCard, so a
 * `?q=<id>` link (a notification, an agent) can be shown, also when it names a group member the
 * queue does not list on its own. Read-only; a question that is missing, someone else's or no
 * longer open is 404. Each test closes only the question it names, so order does not matter.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deleteTestUsers, testSql } from '../../../server/test/db/helpers.ts';
import { appApi, appAudit, errorCode, field, groupMemberQuestion, items, text, tickingClock } from './kit.ts';
import type { Api, Reply } from './kit.ts';
import { API_START, seedRichUser } from './seed.ts';
import type { Seeded } from './seed.ts';

function single(queue: Reply, merchant: string): unknown {
  const found = items(queue, 'singles').find((q) => String(field(q, 'prompt')).includes(merchant));
  if (found === undefined) throw new Error(`no single question about ${merchant}`);
  return found;
}

async function status(questionId: string): Promise<string> {
  const [row] = await testSql()<
    { status: string }[]
  >`select status::text from nett.questions where id = ${questionId}`;
  return row?.status ?? 'missing';
}

describe('get /v1/questions/:id', () => {
  let seeded: Seeded;
  let api: Api;

  beforeAll(async () => {
    seeded = await seedRichUser('app-q-lookup');
    api = await appApi({ now: tickingClock(API_START) });
  });

  afterAll(async () => {
    await deleteTestUsers(seeded.user);
  });

  const queue = async () => api.call(seeded.user, 'GET', '/v1/questions', { query: { limit: '200' } });
  const lookup = async (id: string) => api.call(seeded.user, 'GET', `/v1/questions/${id}`);

  it('answers an open single question with the same card the queue shows', async () => {
    const card = single(await queue(), 'SAMPLE BOOKSHOP');
    const reply = await lookup(text(card, 'id'));
    expect(reply.status).toBe(200);
    expect(reply.body).toStrictEqual(card);
  });

  it('answers a group member that is not the representative (the queue never lists it alone)', async () => {
    const member = await groupMemberQuestion(api, seeded.user, 'SAMPLE SUPERMARKET');
    const q = await queue();
    expect(items(q, 'singles').map((s) => field(s, 'id'))).not.toContain(member);
    const reply = await lookup(member);
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({
      id: member,
      kind: 'categorize',
      transaction: { merchant: 'SAMPLE SUPERMARKET' },
    });
    expect(text(reply, 'amount', 'formatted')).toMatch(/^Rs /u);
  });

  it('is 404 once the question is answered', async () => {
    const card = single(await queue(), 'SAMPLE FASHION');
    const id = text(card, 'id');
    const answered = await api.call(seeded.user, 'POST', `/v1/questions/${id}/answer`, {
      body: { optionId: text(card, 'bestOptionId'), saveAsRule: false },
    });
    expect(answered.status).toBe(200);
    await expect(status(id)).resolves.toBe('answered');
    const reply = await lookup(id);
    expect(reply.status).toBe(404);
    expect(reply.body).toStrictEqual({
      error: { code: 'not_found', message: 'This question is no longer open.' },
    });
  });

  it('is 404 once the question is dismissed', async () => {
    const id = text(single(await queue(), 'SAMPLEGAMES'), 'id');
    const dismissed = await api.call(seeded.user, 'POST', `/v1/questions/${id}/dismiss`);
    expect(dismissed.status).toBe(204);
    const reply = await lookup(id);
    expect(`${reply.status} ${errorCode(reply)}`).toBe('404 not_found');
  });

  it('is 404 for an unknown id, a malformed id and an id with something after it', async () => {
    const replies = await Promise.all([
      lookup(crypto.randomUUID()),
      lookup('12345'),
      api.call(seeded.user, 'GET', `/v1/questions/${crypto.randomUUID()}/extra`),
    ]);
    expect(replies.map((r) => `${r.status} ${errorCode(r)}`)).toStrictEqual([
      '404 not_found',
      '404 not_found',
      '404 not_found',
    ]);
  });

  it('only reads: no audit row, and the question stays open', async () => {
    const id = text(single(await queue(), 'EXAMPLEHOST'), 'id');
    const before = await appAudit(seeded.user);
    await lookup(id);
    await lookup(id.toUpperCase());
    await expect(appAudit(seeded.user)).resolves.toStrictEqual(before);
    await expect(status(id)).resolves.toBe('open');
  });

  it('takes only GET (405 with Allow)', async () => {
    const id = text(single(await queue(), 'EXAMPLEHOST'), 'id');
    const reply = await api.call(seeded.user, 'DELETE', `/v1/questions/${id}`);
    expect(`${reply.status} ${errorCode(reply)} ${String(reply.headers.get('allow'))}`).toBe(
      '405 method_not_allowed GET',
    );
  });
});
