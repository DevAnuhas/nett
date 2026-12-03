/**
 * resolve_group by option through MCP with the real use-cases (design review 2): option ids are
 * positions in one question's list, so the agent sends the representativeQuestionId it read the
 * option from, and a newer payment that ranks its options differently changes nothing.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAgentToken, createDevice } from '@nett/server/access.ts';
import { createAccount } from '@nett/server/accounts.ts';
import { createIngestHandler } from '@nett/server/platform/ingest-http.ts';
import { z } from 'zod';
import { createNettMcpHandler } from '../../src/server.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { RESOURCE, call, ingestRequest, purchaseSms } from './mcp-kit.ts';

const optionShape = z.looseObject({
  id: z.string(),
  label: z.string(),
  action: z.looseObject({ type: z.string(), categoryId: z.string().optional() }),
});
const queueShape = z.looseObject({
  groups: z.array(
    z.looseObject({ key: z.string(), representativeQuestionId: z.string(), options: z.array(optionShape) }),
  ),
});
type Group = z.infer<typeof queueShape>['groups'][number];

function handler() {
  return createNettMcpHandler({
    sql: testSql(),
    resourceUrl: RESOURCE,
    authorizationServer: null,
    oauth: null,
  });
}

async function firstGroup(token: string): Promise<Group> {
  const result = await call(handler(), token, 'get_review_queue', {});
  const [group] = queueShape.parse(result.structured).groups;
  if (group === undefined) throw new Error('no group in the queue');
  return group;
}

/** The first option that files into a category. */
function categoryOption(group: Group): z.infer<typeof optionShape> {
  const option = group.options.find((o) => o.action.type === 'categorize');
  if (option === undefined) throw new Error('the group offers no category');
  return option;
}

/** Points every option of the question at one category: its ranking moved after the agent read it. */
async function shiftOptions(user: TestUser, questionId: string, categoryName: string): Promise<void> {
  const [place] = await testSql()<{ id: string }[]>`
    select id from nett.accounts where owner_id = ${user.userId} and kind = 'expense' and name = ${categoryName}`;
  const action = { type: 'categorize', categoryId: place?.id ?? '' };
  await testSql()`
    update nett.questions set options = (
      select jsonb_agg(case when o->>'id' = 'other' then o else jsonb_set(o, '{action}', ${testSql().json(action)}) end)
      from jsonb_array_elements(options) o)
    where id = ${questionId}`;
}

/** A category other than this one. */
function anotherCategory(label: string): string {
  return label === 'Transport' ? 'Health' : 'Transport';
}

/** The category each of the user's purchases was filed into. */
async function filedTo(user: TestUser): Promise<string[]> {
  const rows = await testSql()<{ name: string }[]>`
    select a.name from nett.ledger_lines l join nett.accounts a on a.id = l.account_id
    where l.owner_id = ${user.userId} and a.kind = 'expense' order by a.name`;
  return rows.map((r) => r.name);
}

describe('resolve_group by option, while the group grows', () => {
  let user: TestUser;
  let device: string;

  beforeAll(async () => {
    user = await createTestUser('mcp-grp-race');
    await asUser(user, async (ctx) =>
      createAccount(ctx, {
        kind: 'bank',
        name: 'ComBank savings',
        currency: 'LKR',
        bankCode: 'combank',
        aliases: [{ kind: 'card_last4', value: '1234' }],
      }),
    );
    const phone = await asUser(user, async (ctx) => createDevice(ctx, 'Phone'));
    device = phone.token;
  });

  afterAll(async () => {
    await deleteTestUsers(user);
  });

  async function purchase(amount: string): Promise<void> {
    const res = await createIngestHandler({ sql: testSql() })(
      ingestRequest(device, purchaseSms('SAMPLE PANTRY', amount)),
    );
    if (res.status !== 202) throw new Error(`ingest answered ${res.status}`);
  }

  it('files the group with the option the agent read, and refuses an option without its question', async () => {
    await purchase('850.00');
    await purchase('920.00');
    const { token } = await asUser(user, async (ctx) =>
      createAgentToken(ctx, { name: 'Race agent', scope: 'read_write' }),
    );
    const seen = await firstGroup(token);
    const option = categoryOption(seen);
    await purchase('640.00');
    const grown = await firstGroup(token);
    await shiftOptions(user, grown.representativeQuestionId, anotherCategory(option.label));
    const missing = await call(handler(), token, 'resolve_group', {
      groupKey: seen.key,
      optionId: option.id,
    });
    const resolved = await call(handler(), token, 'resolve_group', {
      groupKey: seen.key,
      questionId: seen.representativeQuestionId,
      optionId: option.id,
    });
    expect({
      grew: grown.representativeQuestionId !== seen.representativeQuestionId,
      missing: missing.text.startsWith('Error (invalid_input)'),
      resolved: resolved.isError,
      filed: await filedTo(user),
    }).toStrictEqual({
      grew: true,
      missing: true,
      resolved: false,
      filed: [option.label, option.label, option.label],
    });
  });
});
