/**
 * Acceptance at the MCP / ingest level with the real use-cases (no fakes):
 * J10: a PAT reads balances, resolves a question, the audit log shows both calls, and revoking the
 *      token makes the next call 401.
 * J8:  a second user sees none of the first user's data through any MCP read tool, cannot act on
 *      the first user's ids, and the first user's device token only writes into the first user.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAgentToken, createDevice, revokeAgentToken } from '@nett/server/access.ts';
import { createAccount } from '@nett/server/accounts.ts';
import { createIngestHandler } from '@nett/server/platform/ingest-http.ts';
import { z } from 'zod';
import { createNettMcpHandler } from '../../src/server.ts';
import { TOOL_SCOPES } from '../../src/schemas.ts';
import { TOOL_NAMES } from '../../src/tools.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { CASES } from '../cases.ts';

const RESOURCE = 'https://project.supabase.test/functions/v1/mcp';
const HOUR = 3_600_000;

/** A ComBank purchase SMS an hour ago, with the time printed in Colombo as the bank does. */
function purchaseSms(merchant: string, amount: string) {
  const at = new Date(Date.now() - HOUR);
  const local = new Date(at.getTime() + 5.5 * HOUR);
  const dd = String(local.getUTCDate()).padStart(2, '0');
  const mm = String(local.getUTCMonth() + 1).padStart(2, '0');
  const yy = String(local.getUTCFullYear()).slice(2);
  const hour = local.getUTCHours() % 12 === 0 ? 12 : local.getUTCHours() % 12;
  const time = `${String(hour).padStart(2, '0')}:${String(local.getUTCMinutes()).padStart(2, '0')} ${local.getUTCHours() < 12 ? 'AM' : 'PM'}`;
  return {
    text: `Dear Cardholder, Purchase at ${merchant} COLOMBO 05 LK for LKR ${amount} on ${dd}/${mm}/${yy} ${time} has been authorised on your debit card ending #1234.`,
    sender: 'COMBANK',
    received_at: new Date(at.getTime() + 60_000).toISOString(),
  };
}

const toolResult = z.looseObject({
  isError: z.boolean().optional(),
  structuredContent: z.record(z.string(), z.unknown()).optional(),
  content: z.array(z.looseObject({ text: z.string() })).default([]),
});

interface Call {
  status: number;
  isError: boolean;
  text: string;
  structured: Record<string, unknown>;
}

async function call(
  handler: (r: Request) => Promise<Response>,
  token: string,
  name: string,
  args: unknown,
): Promise<Call> {
  const res = await handler(
    new Request(RESOURCE, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': '2025-06-18',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: args },
      }),
    }),
  );
  const raw = await res.text();
  if (res.status !== 200) return { status: res.status, isError: true, text: raw, structured: {} };
  const line = raw.split('\n').find((l) => l.startsWith('data: '));
  const body: unknown = JSON.parse(line === undefined ? raw : line.slice(6));
  const result = toolResult.parse(
    typeof body === 'object' && body !== null ? Reflect.get(body, 'result') : {},
  );
  return {
    status: res.status,
    isError: result.isError === true,
    text: result.content.map((c) => c.text).join(''),
    structured: result.structuredContent ?? {},
  };
}

function ingestRequest(token: string, sms: ReturnType<typeof purchaseSms>): Request {
  return new Request('http://localhost/functions/v1/ingest', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(sms),
  });
}

interface World {
  bankId: string;
  questionId: string;
  transactionId: string;
}

/** A user with a ComBank account, a device, and one SMS purchase that raised a question. */
async function seedUserWithQuestion(user: TestUser, merchant: string): Promise<World> {
  const bank = await asUser(user, async (ctx) =>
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
  const res = await ingest(ingestRequest(device.token, purchaseSms(merchant, '850.00')));
  if (res.status !== 202) throw new Error(`ingest answered ${res.status}: ${await res.text()}`);
  const [question] = await testSql()<{ id: string; transaction_id: string }[]>`
    select id, transaction_id from nett.questions where owner_id = ${user.userId} and status = 'open'`;
  if (question === undefined) throw new Error('the SMS raised no question');
  return { bankId: bank.id, questionId: question.id, transactionId: question.transaction_id };
}

/** True when `text` mentions any of the secrets. */
function leaksAny(text: string | undefined, secrets: readonly string[]): boolean {
  return secrets.some((secret) => (text ?? '').includes(secret));
}

async function auditActions(user: TestUser, tokenId: string): Promise<string[]> {
  const rows = await testSql()<{ action: string; outcome: string }[]>`
    select action, outcome from nett.audit_log where owner_id = ${user.userId} and actor_id = ${tokenId} order by id`;
  return rows.map((r) => `${r.action}:${r.outcome}`);
}

describe('j10: an agent with a personal access token', () => {
  let user: TestUser;
  let world: World;

  beforeAll(async () => {
    user = await createTestUser('j10');
    world = await seedUserWithQuestion(user, 'SAMPLE CAFE');
  });

  afterAll(async () => {
    await deleteTestUsers(user);
  });

  it('reads balances, resolves a question, is audited, and is locked out once revoked', async () => {
    const handler = createNettMcpHandler({
      sql: testSql(),
      resourceUrl: RESOURCE,
      authorizationServer: null,
      oauth: null,
    });
    const { token, item } = await asUser(user, async (ctx) =>
      createAgentToken(ctx, { name: 'Sample agent', scope: 'read_write' }),
    );
    const balances = await call(handler, token, 'get_balances', {});
    const categories = z
      .array(z.looseObject({ id: z.string(), name: z.string() }))
      .parse(balances.structured.categories);
    const eatingOut = categories.find((c) => c.name === 'Eating out');
    const resolved = await call(handler, token, 'resolve_question', {
      questionId: world.questionId,
      custom: { type: 'categorize', categoryId: eatingOut?.id },
    });
    expect([balances.isError, resolved.isError, balances.text.includes('Rs 850.00')]).toStrictEqual([
      false,
      false,
      true,
    ]);
    await expect(auditActions(user, item.id)).resolves.toStrictEqual([
      'mcp.get_balances:ok',
      'mcp.resolve_question:ok',
    ]);
    await asUser(user, async (ctx) => revokeAgentToken(ctx, item.id));
    const after = await call(handler, token, 'get_balances', {});
    expect(after.status).toBe(401);
  });
});

describe('j8: a second user', () => {
  let alice: TestUser;
  let bob: TestUser;
  let aliceWorld: World;
  let bobToken: string;

  beforeAll(async () => {
    alice = await createTestUser('j8-alice');
    bob = await createTestUser('j8-bob');
    aliceWorld = await seedUserWithQuestion(alice, 'SAMPLE BAKERY');
    await seedUserWithQuestion(bob, 'SAMPLE BOOKS');
    const created = await asUser(bob, async (ctx) =>
      createAgentToken(ctx, { name: 'Bob agent', scope: 'read_write' }),
    );
    bobToken = created.token;
  });

  afterAll(async () => {
    await deleteTestUsers(alice, bob);
  });

  it("sees nothing of the first user's through any read tool", async () => {
    const handler = createNettMcpHandler({
      sql: testSql(),
      resourceUrl: RESOURCE,
      authorizationServer: null,
      oauth: null,
    });
    const reads = TOOL_NAMES.filter((n) => TOOL_SCOPES[n] === 'read');
    const texts = await Promise.all(
      reads.map(async (n) => call(handler, bobToken, n, CASES[n].good[0]).then((c) => c.text)),
    );
    const secrets = [
      aliceWorld.bankId,
      aliceWorld.questionId,
      aliceWorld.transactionId,
      alice.userId,
      'SAMPLE BAKERY',
    ];
    const leaks = reads.filter((_, i) => leaksAny(texts[i], secrets));
    expect(leaks).toStrictEqual([]);
    expect(texts.join('')).toContain('SAMPLE BOOKS');
  });

  it("cannot answer, settle against or post to the first user's ids", async () => {
    const handler = createNettMcpHandler({
      sql: testSql(),
      resourceUrl: RESOURCE,
      authorizationServer: null,
      oauth: null,
    });
    const attempts = await Promise.all([
      call(handler, bobToken, 'resolve_question', { questionId: aliceWorld.questionId, optionId: 'a' }),
      call(handler, bobToken, 'add_transaction', {
        amount: { minor: 100, currency: 'LKR' },
        direction: 'out',
        description: 'Cross-user attempt',
        accountId: aliceWorld.bankId,
      }),
      call(handler, bobToken, 'get_import_status', { importId: aliceWorld.questionId }),
    ]);
    expect(attempts.map((a) => a.isError)).toStrictEqual([true, true, true]);
    const [question] = await testSql()<
      { status: string }[]
    >`select status from nett.questions where id = ${aliceWorld.questionId}`;
    const [count] = await testSql()<{ n: number }[]>`
      select count(*)::integer as n from nett.transactions where owner_id = ${alice.userId}`;
    expect([question?.status, count?.n]).toStrictEqual(['open', 1]);
  });

  it("only ever writes the first user's SMS into the first user's ledger", async () => {
    const counts = await testSql()<{ owner_id: string; n: number }[]>`
      select owner_id, count(*)::integer as n from nett.originals
      where owner_id in (${alice.userId}, ${bob.userId}) and body like '%SAMPLE BAKERY%' group by owner_id`;
    expect(counts.map((c) => [c.owner_id, c.n])).toStrictEqual([[alice.userId, 1]]);
  });
});
