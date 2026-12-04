/**
 * scripts/reset-workspace.ts against Postgres: a dry run changes nothing; --apply wipes the ledger,
 * re-creates the owner's money accounts and replays their SMS through the real ingest (the ones
 * before the new start are dropped), and the report holds counts only. Each test owns its user.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { runWorkspaceReset } from '../../../../../scripts/lib/reset/run.ts';
import type { ResetOptions } from '../../../../../scripts/lib/reset/run.ts';
import { workspaceCounts } from '../../../src/workspace.ts';
import { asUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { replay, scenarioLedger } from '../engine/scenario-kit.ts';

/** SMS from mid-November on are kept; nett starts counting on 20 Nov. */
const OPTIONS = {
  keepSmsSince: '2026-11-15T00:00:00.000Z',
  trackFrom: '2026-11-20',
  restoreAccounts: true,
} as const;

async function counts(user: TestUser): Promise<Record<string, number>> {
  const result = await asUser(user, async (ctx) => workspaceCounts(ctx));
  return Object.fromEntries([...result.wiped, ...result.kept].map((t) => [t.table, t.rows]));
}

/** Words from the scenario that must never appear in a report: merchants, banks, account numbers. */
const CONTENT = ['SAMPLE', 'ComBank', 'Sampath', '8000000001', '100000000001', '1234', 'Purchase'];

function leaks(report: unknown): string[] {
  const text = JSON.stringify(report);
  return CONTENT.filter((word) => text.includes(word));
}

/** The replay's results summed, and whether it has any of these kinds. */
function replaySummary(replayed: Record<string, number> | undefined) {
  const entries = Object.entries(replayed ?? {});
  return {
    total: entries.reduce((sum, [, n]) => sum + n, 0),
    droppedBeforeStart: entries.some(([key, n]) => key === 'dropped:before_start' && n > 0),
    accepted: entries.some(([key]) => key.startsWith('accepted:')),
  };
}

async function run(user: TestUser, options: Omit<ResetOptions, 'owner'>) {
  return runWorkspaceReset(testSql(), { owner: user.userId, ...options }, null);
}

describe('reset-workspace script', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function owner(label: string): Promise<TestUser> {
    const ledger = await scenarioLedger(label);
    users.push(ledger.user);
    await replay(ledger, 'two-bank-nov-2026');
    return ledger.user;
  }

  it('dry run: counts what it would wipe and replay, changes nothing, prints no content', async () => {
    const user = await owner('script-dry');
    const before = await counts(user);
    const report = await run(user, { ...OPTIONS, apply: false });
    expect({
      mode: report.mode,
      wipedTransactions: report.before.wiped.transactions,
      smsToReplay: report.smsToReplay > 0,
      moneyAccounts: report.moneyAccounts,
      unchanged: await counts(user),
      leaks: leaks(report),
    }).toStrictEqual({
      mode: 'dry-run',
      wipedTransactions: before.transactions,
      smsToReplay: true,
      // ComBank and Sampath, and the PayPal wallet the November statement created.
      moneyAccounts: 3,
      unchanged: before,
      leaks: [],
    });
  });

  it('apply: wipes, restores the accounts, replays the kept SMS from the new start, counts only', async () => {
    const user = await owner('script-apply');
    const report = await run(user, { ...OPTIONS, apply: true });
    const [profile] = await testSql()<{ track_from: string }[]>`
      select track_from::text from nett.profiles where owner_id = ${user.userId}`;
    const replayed = replaySummary(report.replay);
    expect({
      mode: report.mode,
      notEmpty: report.notEmpty,
      restored: report.restoredAccounts,
      replayed: replayed.total === report.smsToReplay,
      droppedBeforeStart: replayed.droppedBeforeStart,
      accepted: replayed.accepted,
      after: report.after,
      trackFrom: profile?.track_from,
      leaks: leaks(report),
    }).toStrictEqual({
      mode: 'applied',
      notEmpty: [],
      restored: 3,
      replayed: true,
      droppedBeforeStart: true,
      accepted: true,
      after: { moneyAccounts: 3, moneyAccountsWithAliases: 2 },
      trackFrom: '2026-11-20',
      leaks: [],
    });
  });

  it('refuses to replay without the accounts, and to apply without a start date', async () => {
    const user = await owner('script-refuse');
    const before = await counts(user);
    const attempts = await Promise.all([
      run(user, {
        keepSmsSince: OPTIONS.keepSmsSince,
        restoreAccounts: false,
        trackFrom: OPTIONS.trackFrom,
        apply: true,
      }).catch(String),
      run(user, { restoreAccounts: false, apply: true }).catch(String),
    ]);
    expect([attempts, await counts(user)]).toStrictEqual([
      [
        'Error: replaying SMS needs their accounts: add --restore-accounts',
        'Error: --apply needs --track-from',
      ],
      before,
    ]);
  });
});
