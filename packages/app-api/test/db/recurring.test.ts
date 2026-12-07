import { afterAll, describe, expect, it } from 'vitest';
import { one } from '@nett/server';
import { addDays } from '@nett/core/ledger/dates.ts';
import type { Ctx } from '@nett/server';
import { listRecurringCharges } from '@nett/server/recurring.ts';
import { countStartOverThings } from '@nett/server/workspace.ts';
import { asUser, createTestUser, deleteTestUsers } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { appApi } from './kit.ts';

const DATES = ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30'];
const NOW = new Date('2026-05-04T00:00:00Z');

async function statement(ctx: Ctx): Promise<{ bank: string; category: string; importId: string }> {
  const bank = one(
    await ctx.tx<{ id: string }[]>`
    insert into nett.accounts (kind, name, currency, bank_code)
    values ('bank', 'Sample recurring bank', 'LKR', 'combank') returning id`,
  ).id;
  const category = one(
    await ctx.tx<{ id: string }[]>`
    select id from nett.accounts where name = 'Subscriptions' and kind = 'expense' limit 1`,
  ).id;
  const original = one(
    await ctx.tx<{ id: string }[]>`
    insert into nett.originals (kind, fingerprint, storage_path, received_at, via)
    values ('statement', ${crypto.randomUUID()}, ${`${ctx.userId}/sample.csv`}, ${ctx.now}, 'test') returning id`,
  ).id;
  const importId = one(
    await ctx.tx<{ id: string }[]>`
    insert into nett.statement_imports (original_id, account_id, bank_code, format, status)
    values (${original}, ${bank}, 'combank', 'combank-csv-v1', 'reconciled') returning id`,
  ).id;
  return { bank, category, importId };
}

async function seedCharges(ctx: Ctx, statementDescription = 'SAMPLE HOSTING'): Promise<void> {
  const { bank, category, importId } = await statement(ctx);
  for (const [seq, date] of DATES.entries()) {
    const row = one(
      // oxlint-disable-next-line no-await-in-loop -- each charge has its own immutable statement evidence
      await ctx.tx<{ id: string }[]>`
      insert into nett.statement_rows (import_id, account_id, seq, txn_date, description, amount_minor, fingerprint, outcome)
      values (${importId}, ${bank}, ${seq}, ${date}, ${statementDescription}, -120000, ${crypto.randomUUID()}, 'created') returning id`,
    ).id;
    const txn = one(
      // oxlint-disable-next-line no-await-in-loop -- balance this transaction against the statement row above
      await ctx.tx<{ id: string }[]>`
      insert into nett.transactions (kind, state, source, purchase_date, posted_date, description, merchant)
      values ('purchase', 'confirmed', 'sms', ${addDays(date, -1)}, ${date}, 'SAMPLE HOSTING', 'SAMPLE HOSTING') returning id`,
    ).id;
    // oxlint-disable-next-line no-await-in-loop -- both ledger lines are written in the fixture transaction
    await ctx.tx`insert into nett.ledger_lines
      (transaction_id, account_id, amount_minor, currency, clear_state, cleared_on, statement_row_id)
      values (${txn}, ${bank}, -120000, 'LKR', 'cleared', ${date}, ${row}),
             (${txn}, ${category}, 120000, 'LKR', null, null, null)`;
  }
}

async function lineValues(ctx: Ctx) {
  return [
    ...(await ctx.tx`select id, transaction_id, account_id, amount_minor, currency from nett.ledger_lines order by id`),
  ];
}

describe('recurring charge decisions', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  it('confirms the exact suggestion only for its owner and leaves ledger lines intact', async () => {
    const owner = await createTestUser('recurring-owner');
    const other = await createTestUser('recurring-other');
    users.push(owner, other);
    await asUser(owner, seedCharges, { now: NOW });
    const before = await asUser(owner, lineValues, { now: NOW });
    const charges = await asUser(owner, listRecurringCharges, { now: NOW });
    const pattern = one(charges.suggestions);
    expect(pattern.evidence.map(({ date }) => date)).toStrictEqual(DATES);
    const api = await appApi({ now: () => NOW });
    const body = {
      seriesId: pattern.seriesId,
      evidenceVersion: pattern.evidenceVersion,
      decision: 'confirmed',
    };
    const denied = await api.call(other, 'POST', '/v1/recurring/decision', { body });
    const stale = await api.call(owner, 'POST', '/v1/recurring/decision', {
      body: { ...body, evidenceVersion: 'a'.repeat(64) },
    });
    const confirmed = await api.call(owner, 'POST', '/v1/recurring/decision', { body });
    expect([denied.status, stale.status, confirmed.status]).toStrictEqual([409, 409, 204]);
    await expect(asUser(owner, listRecurringCharges, { now: NOW })).resolves.toStrictEqual({
      suggestions: [],
      confirmed: [pattern],
    });
    await expect(asUser(other, listRecurringCharges, { now: NOW })).resolves.toStrictEqual({
      suggestions: [],
      confirmed: [],
    });
    await expect(asUser(owner, countStartOverThings, { readOnly: true })).resolves.toMatchObject({
      recurring_charge: 1,
    });
    await expect(asUser(other, countStartOverThings, { readOnly: true })).resolves.toMatchObject({
      recurring_charge: 0,
    });
    await expect(asUser(owner, lineValues, { now: NOW })).resolves.toStrictEqual(before);
  });

  it('drops reloads when the statement is the only evidence that labels them', async () => {
    const owner = await createTestUser('recurring-statement-reload');
    users.push(owner);
    await asUser(owner, async (ctx) => seedCharges(ctx, 'SAMPLE HOSTING RELOAD'), { now: NOW });
    await expect(asUser(owner, listRecurringCharges, { now: NOW })).resolves.toStrictEqual({
      suggestions: [],
      confirmed: [],
    });
  });

  it('accepts exactly one concurrent decision and treats a matching retry as a no-op', async () => {
    const owner = await createTestUser('recurring-race');
    users.push(owner);
    await asUser(owner, seedCharges, { now: NOW });
    const { suggestions } = await asUser(owner, listRecurringCharges, { now: NOW });
    const pattern = one(suggestions);
    const api = await appApi({ now: () => NOW });
    const decisions = ['confirmed', 'dismissed'] as const;
    const choose = async (decision: (typeof decisions)[number]) =>
      api.call(owner, 'POST', '/v1/recurring/decision', {
        body: { seriesId: pattern.seriesId, evidenceVersion: pattern.evidenceVersion, decision },
      });
    const results = await Promise.all(decisions.map(async (decision) => choose(decision)));
    expect(results.map(({ status }) => status).toSorted((a, b) => a - b)).toStrictEqual([204, 409]);
    const winner = one(decisions.filter((_, index) => results[index]?.status === 204));
    const repeated = await choose(winner);
    expect(repeated.status).toBe(204);
  });
});
