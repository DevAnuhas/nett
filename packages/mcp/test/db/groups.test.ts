/**
 * Question groups through MCP with the real use-cases (contracts-5 §A): get_review_queue lists a
 * group, a read token cannot resolve it, a write token resolves it with one rule (audited once,
 * with the count) and undo_rule sends every member back, and another owner never sees the key.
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

const queueShape = z.looseObject({
  groups: z.array(z.looseObject({ key: z.string(), label: z.string(), count: z.number() })),
  singles: z.array(z.unknown()),
  progress: z.looseObject({ taught: z.number(), total: z.number() }).nullable(),
});
const resolvedShape = z.looseObject({
  rule: z.looseObject({ id: z.string() }),
  resolvedQuestionIds: z.array(z.string()),
  transactionIds: z.array(z.string()),
});

function handler() {
  return createNettMcpHandler({
    sql: testSql(),
    resourceUrl: RESOURCE,
    authorizationServer: null,
    oauth: null,
  });
}

/** A ComBank account, a phone, and two purchases at one merchant: one open group of two. */
async function seedGroup(user: TestUser, merchant: string): Promise<void> {
  await asUser(user, async (ctx) =>
    createAccount(ctx, {
      kind: 'bank',
      name: 'ComBank savings',
      currency: 'LKR',
      bankCode: 'combank',
      aliases: [{ kind: 'card_last4', value: '1234' }],
    }),
  );
  const device = await asUser(user, async (ctx) => createDevice(ctx, 'Phone'));
  const ingest = createIngestHandler({ sql: testSql() });
  for (const amount of ['850.00', '920.00']) {
    // oxlint-disable-next-line no-await-in-loop -- one SMS after the other, as a phone sends them
    const res = await ingest(ingestRequest(device.token, purchaseSms(merchant, amount)));
    if (res.status !== 202) throw new Error(`ingest answered ${res.status}`);
  }
}

async function tokenFor(
  user: TestUser,
  scope: 'read' | 'read_write',
): Promise<{ token: string; id: string }> {
  const { token, item } = await asUser(user, async (ctx) =>
    createAgentToken(ctx, { name: `Agent ${scope}`, scope }),
  );
  return { token, id: item.id };
}

async function openQuestions(user: TestUser): Promise<number> {
  const [row] = await testSql()<{ n: number }[]>`
    select count(*)::integer as n from nett.questions where owner_id = ${user.userId} and status = 'open'`;
  return row?.n ?? 0;
}

interface AuditRow {
  action: string;
  outcome: string;
  target_type: string | null;
  detail: Record<string, unknown>;
}

async function auditOf(user: TestUser, actorId: string): Promise<AuditRow[]> {
  const rows = await testSql()<AuditRow[]>`
    select action, outcome, target_type, detail from nett.audit_log
    where owner_id = ${user.userId} and actor_id = ${actorId} order by id`;
  return [...rows];
}

async function outcomesOf(user: TestUser, actorId: string): Promise<string[]> {
  const rows = await auditOf(user, actorId);
  return rows.map((r) => `${r.action}:${r.outcome}`);
}

async function categoryId(user: TestUser, name: string): Promise<string> {
  const [row] = await testSql()<{ id: string }[]>`
    select id from nett.accounts where owner_id = ${user.userId} and kind = 'expense' and name = ${name}`;
  if (row === undefined) throw new Error(`no category ${name}`);
  return row.id;
}

type Queue = z.infer<typeof queueShape>;

/** The review queue as an agent with this token reads it, and its raw text. */
async function queueFor(token: string): Promise<{ queue: Queue; text: string }> {
  const result = await call(handler(), token, 'get_review_queue', {});
  return { queue: queueShape.parse(result.structured), text: result.text };
}

/** resolve_group with "Eating out" for the first group in the queue this token reads. */
async function resolveFirstGroup(user: TestUser, token: string, groupKey: string | undefined) {
  return call(handler(), token, 'resolve_group', {
    groupKey,
    custom: { type: 'categorize', categoryId: await categoryId(user, 'Eating out') },
  });
}

/** True when the text mentions any of these. */
function mentionsAny(text: string, needles: readonly string[]): boolean {
  return needles.some((n) => text.includes(n));
}

describe('question groups through MCP', () => {
  let alice: TestUser;
  let bob: TestUser;

  beforeAll(async () => {
    alice = await createTestUser('mcp-grp-alice');
    bob = await createTestUser('mcp-grp-bob');
    await seedGroup(alice, 'SAMPLE BAKERY');
    await seedGroup(bob, 'SAMPLE BOOKS');
  });

  afterAll(async () => {
    await deleteTestUsers(alice, bob);
  });

  it('refuses resolve_group to a read token, which still reads the group', async () => {
    const reader = await tokenFor(alice, 'read');
    const { queue } = await queueFor(reader.token);
    const [group] = queue.groups;
    const attempt = await resolveFirstGroup(alice, reader.token, group?.key);
    expect({
      group: [group?.label.startsWith('SAMPLE BAKERY'), group?.count, queue.progress],
      refused: [attempt.isError, attempt.text.startsWith('Error (permission_denied)')],
      open: await openQuestions(alice),
      audit: await outcomesOf(alice, reader.id),
    }).toStrictEqual({
      group: [true, 2, { taught: 0, total: 1 }],
      refused: [true, true],
      open: 2,
      audit: ['mcp.get_review_queue:ok', 'mcp.resolve_group:denied'],
    });
  });

  it('never shows another owner’s group, nor lets them answer it', async () => {
    const reader = await tokenFor(alice, 'read');
    const { queue: aliceQueue } = await queueFor(reader.token);
    const [aliceGroup] = aliceQueue.groups;
    const bobs = await tokenFor(bob, 'read_write');
    const seen = await queueFor(bobs.token);
    const attempt = await resolveFirstGroup(bob, bobs.token, aliceGroup?.key);
    expect({
      leaked: mentionsAny(seen.text, ['SAMPLE BAKERY', String(aliceGroup?.key)]),
      own: seen.queue.groups.map((g) => g.label.startsWith('SAMPLE BOOKS')),
      attempt: attempt.text.startsWith('Error (not_found)'),
      aliceOpen: await openQuestions(alice),
    }).toStrictEqual({ leaked: false, own: [true], attempt: true, aliceOpen: 2 });
  });

  it('resolves a group for a write token with one rule, audited once with the count; undo reopens it', async () => {
    const writer = await tokenFor(alice, 'read_write');
    const { queue } = await queueFor(writer.token);
    const [group] = queue.groups;
    const resolved = await resolveFirstGroup(alice, writer.token, group?.key);
    const result = resolvedShape.parse(resolved.structured);
    const { queue: after } = await queueFor(writer.token);
    const openAfter = await openQuestions(alice);
    await call(handler(), writer.token, 'undo_rule', { ruleId: result.rule.id });
    const { queue: undone } = await queueFor(writer.token);
    const audit = await auditOf(alice, writer.id);
    expect({
      filed: [result.resolvedQuestionIds.length, result.transactionIds.length],
      after: [after.groups.length, after.progress, openAfter],
      undone: undone.groups.map((g) => [g.key, g.count]),
      audit: audit.filter((r) => r.action === 'mcp.resolve_group'),
    }).toStrictEqual({
      filed: [2, 2],
      after: [0, null, 0],
      undone: [[group?.key, 2]],
      audit: [{ action: 'mcp.resolve_group', outcome: 'ok', target_type: 'rule', detail: { count: 2 } }],
    });
  });
});
