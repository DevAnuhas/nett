/**
 * The owner's situation in miniature: four months of ComBank history (history-aug-nov-2026) imported
 * with nett counting from 1 Nov 2026. Only November is recorded, the account opens with the
 * statement's own balance at the end of 31 Oct, it reconciles to the cent, and nothing before
 * November is asked about.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { getParser } from '@nett/core/parsers/index.ts';
import { loadBytes } from '../../../../../scripts/lib/scenarios/load.ts';
import { updateProfile } from '../../../src/access.ts';
import { asUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { replay, scenarioLedger } from './scenario-kit.ts';

const SCENARIO = 'history-aug-nov-2026';
const START = '2026-11-01';

/** The CSV as the ComBank plug-in reads it: its November rows and its balance at the end of 31 Oct. */
async function fileFacts(): Promise<{ november: number; balanceOn31Oct: number }> {
  const parser = getParser('combank');
  const parsed = parser?.parseStatement('combank.csv', await loadBytes(SCENARIO, 'combank.csv'));
  if (parsed?.ok !== true) throw new Error('the scenario CSV does not parse');
  const { rows, opening } = parsed.statement;
  const before = rows.filter((r) => r.txnDate < START);
  return {
    november: rows.length - before.length,
    balanceOn31Oct: before.at(-1)?.balance ?? opening,
  };
}

async function recorded(user: TestUser) {
  return asUser(user, async (ctx) => {
    const [rows] = await ctx.tx<{ n: number; first: string }[]>`
      select count(*)::int as n, min(txn_date)::text as first from nett.statement_rows`;
    const [imported] = await ctx.tx<{ status: string; opening: string; period_start: string }[]>`
      select status::text, opening_minor::text as opening, period_start::text from nett.statement_imports`;
    const asked = await ctx.tx<{ d: string }[]>`
      select t.purchase_date::text as d from nett.questions q join nett.transactions t on t.id = q.transaction_id
      where q.status = 'open'`;
    return {
      rows: rows?.n,
      firstRow: rows?.first,
      status: imported?.status,
      opening: Number(imported?.opening),
      periodStart: imported?.period_start,
      questions: asked.length,
      questionsBeforeStart: asked.filter((q) => q.d < START).length,
    };
  });
}

describe('history-aug-nov-2026 from 1 Nov', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  it('records November only, opening with the 31 Oct balance, reconciled, asking nothing earlier', async () => {
    const ledger = await scenarioLedger('history-from-nov');
    users.push(ledger.user);
    await asUser(ledger.user, async (ctx) => updateProfile(ctx, { trackFrom: START }), {
      now: new Date('2026-12-04T10:00:00+05:30'),
    });
    await replay(ledger, SCENARIO);
    const facts = await fileFacts();
    await expect(recorded(ledger.user)).resolves.toStrictEqual({
      rows: facts.november,
      firstRow: '2026-11-03',
      status: 'reconciled',
      opening: facts.balanceOn31Oct,
      periodStart: START,
      questions: facts.november,
      questionsBeforeStart: 0,
    });
  });
});
