/**
 * scripts/reset-workspace.ts, the parts that can lose data: the kept SMS live only in the script's
 * memory between the wipe and the replay, so the run is all or nothing, its dry run rehearses the
 * replay it will do, an SMS sent meanwhile is not lost, and every kept SMS comes back where it was.
 * Each test owns its users.
 */
import { PostgresError } from 'postgres';
import { afterAll, describe, expect, it } from 'vitest';
import { runWorkspaceReset } from '../../../../../scripts/lib/reset/run.ts';
import type { ResetHooks, ResetOptions } from '../../../../../scripts/lib/reset/run.ts';
import { failureLine } from '../../../../../scripts/reset-workspace.ts';
import { addAlias } from '../../../src/accounts.ts';
import { NettError } from '../../../src/errors.ts';
import { asUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import {
  counts,
  landed,
  phoneDuringRun,
  replayOutcomes,
  settled,
  smsOnlyOwner,
  stillStored,
  storedSms,
} from './reset-kit.ts';

/** SMS from 1 Nov are kept; Nett counts from 15 Nov, so the first half is dropped on replay. */
const OPTIONS = {
  keepSmsSince: '2026-11-01T00:00:00.000Z',
  trackFrom: '2026-11-15',
  restoreAccounts: true,
} as const;

async function reset(user: TestUser, options: Omit<ResetOptions, 'owner'>, hooks?: ResetHooks) {
  return runWorkspaceReset(testSql(), { owner: user.userId, ...options }, null, hooks);
}

describe('reset-workspace script: nothing kept is lost', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function owner(label: string): Promise<Awaited<ReturnType<typeof smsOnlyOwner>>> {
    const made = await smsOnlyOwner(label);
    users.push(made.ledger.user);
    return made;
  }

  it('a failure after the wipe changes nothing: the ledger, accounts and SMS are all still there', async () => {
    const { ledger } = await owner('safety-atomic');
    // A card alias saved before the use-cases checked its shape: the restore refuses it.
    await testSql()`
      insert into nett.account_aliases (owner_id, account_id, kind, value)
      values (${ledger.user.userId}, ${ledger.combank}, 'card_last4', '12345')`;
    const before = { counts: await counts(ledger.user), sms: await storedSms(ledger.user) };
    const outcome = await settled(reset(ledger.user, { ...OPTIONS, apply: true }));
    expect({
      refused: outcome.startsWith('NettError'),
      counts: await counts(ledger.user),
      sms: await storedSms(ledger.user),
    }).toStrictEqual({ refused: true, ...before });
  });

  it('a crash in the middle of the run rolls all of it back', async () => {
    const { ledger } = await owner('safety-crash');
    const before = { counts: await counts(ledger.user), landed: await landed(ledger.user) };
    const crash: ResetHooks = {
      afterWipe: async () => {
        throw new Error('crashed after the wipe');
      },
    };
    const outcome = await settled(reset(ledger.user, { ...OPTIONS, apply: true }, crash));
    expect({
      outcome,
      counts: await counts(ledger.user),
      landed: await landed(ledger.user),
    }).toStrictEqual({ outcome: 'Error: crashed after the wipe', ...before });
  });

  it('restores an account with more than ten aliases (added one at a time, as Settings does)', async () => {
    const { ledger } = await owner('safety-aliases');
    for (const value of ['1111', '2222', '3333', '4444', '5555', '6666', '7777', '8888', '9999']) {
      // oxlint-disable-next-line no-await-in-loop -- one alias at a time, as Settings adds them
      await asUser(ledger.user, async (ctx) => addAlias(ctx, ledger.combank, { kind: 'card_last4', value }));
    }
    const report = await reset(ledger.user, { ...OPTIONS, apply: true });
    const [aliases] = await testSql()<{ n: number }[]>`
      select count(*)::int as n from nett.account_aliases al join nett.accounts a on a.id = al.account_id
      where al.owner_id = ${ledger.user.userId} and a.name = 'ComBank savings'`;
    expect([report.mode, report.moneyAccountAliases, report.restoredAliases, aliases?.n]).toStrictEqual([
      'applied',
      13,
      13,
      11,
    ]);
  });

  it('dry run rehearses the whole reset, reports what apply will do, and changes nothing', async () => {
    const { ledger } = await owner('safety-rehearse');
    const before = { counts: await counts(ledger.user), landed: await landed(ledger.user) };
    const rehearsal = await reset(ledger.user, { ...OPTIONS, apply: false });
    const unchanged = { counts: await counts(ledger.user), landed: await landed(ledger.user) };
    const applied = await reset(ledger.user, { ...OPTIONS, apply: true });
    expect({
      unchanged,
      rehearsed: [rehearsal.mode, rehearsal.restoredAccounts, rehearsal.replay, rehearsal.notEmpty],
    }).toStrictEqual({
      unchanged: before,
      rehearsed: ['dry-run', applied.restoredAccounts, applied.replay, applied.notEmpty],
    });
  });

  it('replays every kept SMS from the start onto the same account, amount, state and phone', async () => {
    const { ledger } = await owner('safety-landed');
    const before = await landed(ledger.user);
    const report = await reset(ledger.user, { ...OPTIONS, apply: true });
    const after = await landed(ledger.user);
    expect({ after, outcomes: replayOutcomes(report), stored: Object.keys(after).length > 0 }).toStrictEqual({
      // Same fingerprints, same places, same amounts, same phone: nothing moved.
      after: stillStored(before, after),
      // Everything kept is back, or was about a day before the start.
      outcomes: { backOrBeforeStart: true, total: Object.keys(before).length },
      stored: true,
    });
  });

  it('an SMS the phone sends during the run waits for the commit, then lands in the new workspace', async () => {
    const { ledger, device } = await owner('safety-live');
    const phone = phoneDuringRun(ledger.user, device);
    const report = await reset(ledger.user, { ...OPTIONS, apply: true }, phone.hooks);
    expect({ mode: report.mode, ...(await phone.outcome()) }).toStrictEqual({
      mode: 'applied',
      waited: true,
      live: ['accepted', 'estimated'],
      account: 'ComBank savings',
    });
  });

  it('refuses to apply when a kept SMS would not come back (its account is archived), changing nothing', async () => {
    const { ledger } = await owner('safety-archived');
    await testSql()`update nett.accounts set archived_at = now() where id = ${ledger.sampath}`;
    const before = { counts: await counts(ledger.user), sms: await storedSms(ledger.user) };
    const report = await reset(ledger.user, { ...OPTIONS, apply: true });
    expect({
      mode: report.mode,
      counts: await counts(ledger.user),
      sms: await storedSms(ledger.user),
    }).toStrictEqual({ mode: 'refused', ...before });
    expect(report.notReplayed).toBeGreaterThan(0);
  });

  it('prints only codes for a refusal, never what a use-case or the database said', () => {
    const named = new NettError('conflict', 'You already have a bank place called ComBank savings');
    const pg = new PostgresError({
      message: 'invalid input syntax for type uuid: "8000000001"',
      code: '22P02',
    });
    expect([failureLine(named), failureLine(pg)].join('\n')).not.toMatch(/ComBank|8000000001/u);
  });
});
