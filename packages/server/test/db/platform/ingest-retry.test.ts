/**
 * Ingest runs once more when Postgres aborts it as a deadlock or serialization failure (review-24):
 * the Shortcut never retries, so without it the bank alert is lost. The first attempt here does
 * the whole real ingest and is then aborted by the server with SQLSTATE 40P01, exactly as a
 * deadlock victim is (its writes roll back). The SMS must land exactly once; the retry is one, and
 * only one; the audit row counts it and carries no text.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { createDevice } from '../../../src/access.ts';
import type { IngestSmsInput, IngestSmsResult } from '../../../src/contracts.ts';
import type { Ctx } from '../../../src/db.ts';
import { NettError } from '../../../src/errors.ts';
import { ingestSms } from '../../../src/ingest.ts';
import { createIngestHandler } from '../../../src/platform/ingest-http.ts';
import { createBank } from '../engine/helpers.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';

const NOW = new Date('2026-11-17T09:10:00Z');
const TEXT =
  'Dear Cardholder, Purchase at SAMPLE CAFE COLOMBO 05 LK for LKR 850.00 on 17/11/26 02:34 PM has been authorised on your debit card ending #1234.';

/** Aborts the caller's transaction the way Postgres aborts a deadlock victim. */
async function deadlockVictim(ctx: Ctx): Promise<never> {
  await ctx.tx`do $$ begin raise exception 'deadlock detected' using errcode = '40P01'; end $$`;
  throw new Error('the server did not abort the transaction');
}

/** The real ingest, aborted as a deadlock victim on its first `failures` attempts; counts the calls. */
function ingestFailing(failures: number): {
  calls: () => number;
  ingest: (ctx: Ctx, input: IngestSmsInput) => Promise<IngestSmsResult>;
} {
  let calls = 0;
  return {
    calls: () => calls,
    ingest: async (ctx, input) => {
      calls += 1;
      const result = await ingestSms(ctx, input);
      return calls <= failures ? deadlockVictim(ctx) : result;
    },
  };
}

function post(token: string, text: string): Request {
  return new Request('http://localhost/functions/v1/ingest', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ text, sender: 'COMBANK', received_at: '2026-11-17T14:36:02+05:30' }),
  });
}

async function stored(user: TestUser): Promise<{ originals: number; transactions: number }> {
  const [row] = await testSql()<{ originals: number; transactions: number }[]>`
    select (select count(*)::integer from nett.originals where owner_id = ${user.userId} and kind = 'sms') as originals,
           (select count(*)::integer from nett.transactions where owner_id = ${user.userId} and source = 'sms') as transactions`;
  return row ?? { originals: -1, transactions: -1 };
}

async function audits(user: TestUser): Promise<{ outcome: string; detail: Record<string, unknown> }[]> {
  return [
    ...(await testSql()<{ outcome: string; detail: Record<string, unknown> }[]>`
      select outcome, detail from nett.audit_log
      where owner_id = ${user.userId} and action = 'ingest.sms' order by id`),
  ];
}

describe('ingest retries once after a deadlock (review-24)', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function fresh(label: string): Promise<{ user: TestUser; token: string }> {
    const user = await createTestUser(label);
    users.push(user);
    await createBank(user, {
      name: 'ComBank card',
      bankCode: 'combank',
      kind: 'credit_card',
      aliases: [{ kind: 'card_last4', value: '1234' }],
    });
    const { token } = await asUser(user, async (ctx) => createDevice(ctx, 'Retry phone'));
    return { user, token };
  }

  it('lands the SMS exactly once when the first attempt is a deadlock victim', async () => {
    const { user, token } = await fresh('ingest-retry-once');
    const fake = ingestFailing(1);
    const handler = createIngestHandler({ sql: testSql(), now: () => NOW, ingestSms: fake.ingest });
    const res = await handler(post(token, TEXT));
    const body: unknown = await res.json();
    expect({ status: res.status, body, calls: fake.calls() }).toStrictEqual({
      status: 202,
      body: { status: 'accepted' },
      calls: 2,
    });
    await expect(stored(user)).resolves.toStrictEqual({ originals: 1, transactions: 1 });
    const rows = await audits(user);
    expect(rows).toMatchObject([{ outcome: 'ok', detail: { retried: 1, result: 'accepted' } }]);
    expect(JSON.stringify(rows)).not.toContain('SAMPLE CAFE');
  });

  it('retries only once: a second deadlock is a 500, audited with the retry, and nothing is stored', async () => {
    const { user, token } = await fresh('ingest-retry-twice');
    const fake = ingestFailing(2);
    const handler = createIngestHandler({ sql: testSql(), now: () => NOW, ingestSms: fake.ingest });
    const res = await handler(post(token, TEXT));
    expect({ status: res.status, calls: fake.calls() }).toStrictEqual({ status: 500, calls: 2 });
    await expect(stored(user)).resolves.toStrictEqual({ originals: 0, transactions: 0 });
    await expect(audits(user)).resolves.toMatchObject([
      { outcome: 'error', detail: { retried: 1, error: '40P01' } },
    ]);
  });

  it('never retries a refusal that is not a transient conflict', async () => {
    const { user, token } = await fresh('ingest-retry-refusal');
    let calls = 0;
    const handler = createIngestHandler({
      sql: testSql(),
      now: () => NOW,
      ingestSms: async (): Promise<IngestSmsResult> => {
        calls += 1;
        throw new NettError('conflict', 'not a deadlock');
      },
    });
    const res = await handler(post(token, `${TEXT} [refused]`));
    expect({ status: res.status, calls }).toStrictEqual({ status: 500, calls: 1 });
    const rows = await audits(user);
    expect(rows.at(-1)).toMatchObject({ outcome: 'error', detail: { error: 'conflict' } });
    expect(rows.at(-1)?.detail).not.toHaveProperty('retried');
  });
});
