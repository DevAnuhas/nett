/**
 * scripts/reset-workspace.ts against Postgres: a dry run changes nothing; --apply wipes the ledger,
 * re-creates the owner's money accounts and replays their SMS through the real ingest (the ones
 * before the new start are dropped), and the report holds counts only. Each test owns its user.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { needsAttention, runWorkspaceReset } from '../../../../../scripts/lib/reset/run.ts';
import type { ResetOptions } from '../../../../../scripts/lib/reset/run.ts';
import { createDevice } from '../../../src/access.ts';
import { archiveAccount, createAccount } from '../../../src/accounts.ts';
import { bindSmsSender } from '../../../src/formats/senders.ts';
import { ingestSms } from '../../../src/ingest.ts';
import { workspaceCounts } from '../../../src/workspace.ts';
import { asUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { replay, scenarioLedger } from '../engine/scenario-kit.ts';
import { registeredParsers, swapParsersForTests, testBank } from '../formats/sms-kit.ts';

/** SMS from mid-November on are kept; Nett starts counting on 20 Nov. */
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

interface AuditRow {
  actor_type: string;
  actor_id: string | null;
  actor_label: string | null;
  target_type: string | null;
  target_id: string | null;
  outcome: string;
  detail: Record<string, unknown>;
}

/** What an audit row's target names: nothing, an SMS stored now, or a row that is gone. */
function targetName(id: string | null, stored: ReadonlySet<string>): string {
  if (id === null) return 'none';
  return stored.has(id) ? 'stored again' : 'not stored';
}

/**
 * The replay's `ingest.sms` audit rows, summed up: the phone's rows in full, who the script's are
 * from, what each result's target names, which detail keys they carry and their outcomes.
 */
async function replayAudit(user: TestUser, phoneId: string) {
  const rows = await testSql()<AuditRow[]>`
    select actor_type::text, actor_id, actor_label, target_type, target_id, outcome, detail
    from nett.audit_log
    where owner_id = ${user.userId} and action = 'ingest.sms' and detail->>'via' = 'reset-replay'
    order by id`;
  const originals = await testSql()<{ id: string; device_id: string | null }[]>`
    select id, device_id from nett.originals where owner_id = ${user.userId} and kind = 'sms'`;
  const stored = new Set(originals.map((o) => o.id));
  const phoneSms = originals.find((o) => o.device_id === phoneId)?.id ?? null;
  const targets: Record<string, string[]> = {};
  for (const row of rows) {
    const key = `${String(row.detail.result)}:${row.target_type ?? 'none'}`;
    targets[key] = [...new Set([...(targets[key] ?? []), targetName(row.target_id, stored)])];
  }
  return {
    rows: rows.length,
    phone: rows
      .filter((r) => r.actor_type === 'device')
      .map((r) => ({
        actor_type: r.actor_type,
        actor_id: r.actor_id,
        actor_label: r.actor_label,
        target_type: r.target_type,
        targetIsThePhonesSms: r.target_id !== null && r.target_id === phoneSms,
        outcome: r.outcome,
        detail: r.detail,
      })),
    script: [
      ...new Set(
        rows
          .filter((r) => r.actor_type !== 'device')
          .map((r) => `${r.actor_type} / ${r.actor_id} / ${r.actor_label}`),
      ),
    ],
    targets,
    details: [...new Set(rows.map((r) => Object.keys(r.detail).toSorted().join(',')))],
    outcomes: [...new Set(rows.map((r) => r.outcome))],
  };
}

/** The scenario's ComBank account: the one a bound number's texts go to. */
async function comBankAccount(user: TestUser): Promise<{ id: string; name: string }> {
  const [row] = await testSql()<{ id: string; name: string }[]>`
    select id, name from nett.accounts
    where owner_id = ${user.userId} and bank_code = 'combank' and archived_at is null`;
  if (row === undefined) throw new Error('no ComBank account in the scenario');
  return row;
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

  it('replays two identical alerts the phone sent with different delivery ids as two (D-133)', async () => {
    const user = await owner('script-twins');
    const text =
      'Dear Cardholder, Purchase at SAMPLE TWIN KIOSK COLOMBO 05 LK for LKR 450.00 on 25/11/26 09:15 AM has been authorised on your debit card ending #1234.';
    const ids = [crypto.randomUUID(), crypto.randomUUID()].toSorted();
    for (const deliveryId of ids) {
      // oxlint-disable-next-line no-await-in-loop -- one after the other, as the phone sent them
      const sent = await asUser(user, async (ctx) =>
        ingestSms(ctx, {
          text,
          sender: 'COMBANK',
          receivedAt: '2026-11-25T09:16:00+05:30',
          via: 'test',
          deliveryId,
        }),
      );
      expect(sent.status).toBe('accepted');
    }
    const report = await run(user, { ...OPTIONS, apply: true });
    const back = await testSql()<{ delivery_id: string }[]>`
      select delivery_id from nett.originals
      where owner_id = ${user.userId} and kind = 'sms' and delivery_id is not null order by delivery_id`;
    expect({
      mode: report.mode,
      notReplayed: report.notReplayed,
      back: back.map((r) => r.delivery_id),
    }).toStrictEqual({ mode: 'applied', notReplayed: 0, back: ids });
  });

  it('restores the senders the owner added, on the restored accounts, so their kept texts come back (D-132)', async () => {
    const user = await owner('script-bound');
    const combank = await comBankAccount(user);
    await asUser(user, async (ctx) => bindSmsSender(ctx, { sender: '0771234567', accountId: combank.id }));
    const sent = await asUser(user, async (ctx) =>
      ingestSms(ctx, {
        text: 'Dear Cardholder, Purchase at SAMPLE BOUND KIOSK COLOMBO 05 LK for LKR 450.00 on 25/11/26 10:15 AM has been authorised on your debit card ending #1234.',
        sender: '+94 77 123 4567',
        receivedAt: '2026-11-25T10:16:00+05:30',
        via: 'test',
      }),
    );
    expect(sent.status).toBe('accepted');
    const report = await run(user, { ...OPTIONS, apply: true });
    const bound = await testSql()<{ sender: string; name: string }[]>`
      select s.sender, a.name from nett.sms_senders s join nett.accounts a on a.id = s.account_id
      where s.owner_id = ${user.userId}`;
    expect({
      mode: report.mode,
      notReplayed: report.notReplayed,
      restoredBindings: report.restoredBindings,
      bound: [...bound],
      leaks: leaks(report),
    }).toStrictEqual({
      mode: 'applied',
      notReplayed: 0,
      restoredBindings: 1,
      bound: [{ sender: '+94771234567', name: combank.name }],
      leaks: [],
    });
  });

  it('skips and counts a sender a plug-in now claims and one bound to an archived account: the reset completes', async () => {
    const user = await owner('script-skipped');
    const combank = await comBankAccount(user);
    await asUser(user, async (ctx) => bindSmsSender(ctx, { sender: 'TESTBANK', accountId: combank.id }));
    await asUser(user, async (ctx) => {
      const savings = await createAccount(ctx, {
        kind: 'bank',
        name: 'Sample savings',
        currency: 'LKR',
        isSpendable: true,
      });
      await bindSmsSender(ctx, { sender: 'SAMPLEBNK', accountId: savings.id });
      await archiveAccount(ctx, savings.id);
    });
    const restore = swapParsersForTests([...registeredParsers(), testBank]);
    try {
      const report = await run(user, { ...OPTIONS, apply: true });
      expect({
        mode: report.mode,
        smsSenders: report.smsSenders,
        restoredBindings: report.restoredBindings,
        skippedBindings: report.skippedBindings,
        flagged: needsAttention(report),
      }).toStrictEqual({
        mode: 'applied',
        smsSenders: 2,
        restoredBindings: 0,
        skippedBindings: { pluginSender: 1, accountNotRestored: 1 },
        // The run exits non-zero, so the operator sees the skipped senders, not only the JSON.
        flagged: true,
      });
    } finally {
      restore();
    }
  });

  it('audits each replayed SMS as the live ingest does: who sent it, the new original, the outcome, no text', async () => {
    const user = await owner('script-audit');
    const phone = await asUser(user, async (ctx) => createDevice(ctx, 'Sample phone'));
    const phoneId = phone.item.id;
    await asUser(
      user,
      async (ctx) =>
        ingestSms(ctx, {
          text: 'Dear Cardholder, Purchase at SAMPLE AUDIT KIOSK COLOMBO 05 LK for LKR 450.00 on 25/11/26 09:15 AM has been authorised on your debit card ending #1234.',
          sender: 'COMBANK',
          receivedAt: '2026-11-25T09:16:00+05:30',
          via: 'shortcut',
          deviceId: phoneId,
        }),
      { actor: { type: 'device', id: phoneId } },
    );
    const report = await run(user, { ...OPTIONS, apply: true });
    await expect(replayAudit(user, phoneId)).resolves.toStrictEqual({
      rows: report.smsToReplay,
      phone: [
        {
          actor_type: 'device',
          actor_id: phoneId,
          actor_label: 'Replayed after reset',
          target_type: 'original',
          targetIsThePhonesSms: true,
          outcome: 'ok',
          detail: { via: 'reset-replay', result: 'accepted', outcome: 'estimated' },
        },
      ],
      script: ['system / script.reset-workspace / Reset script'],
      targets: { 'accepted:original': ['stored again'], 'dropped:none': ['none'] },
      details: ['outcome,result,via'],
      outcomes: ['ok'],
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
