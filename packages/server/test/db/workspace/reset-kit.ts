/**
 * Helpers for the reset script's safety tests (reset-script-safety.test.ts): an owner whose phone
 * sent a month of SMS, where each stored SMS landed, and a phone sending one more while a run is
 * in progress.
 */
import { vi } from 'vitest';
import { sha256Hex, smsFingerprintSource } from '@nett/core/reconcile/index.ts';
import { loadSms } from '../../../../../scripts/lib/scenarios/load.ts';
import type { ResetHooks, ResetReport } from '../../../../../scripts/lib/reset/run.ts';
import { createDevice } from '../../../src/access.ts';
import { ingestSms } from '../../../src/ingest.ts';
import { resolveDeviceToken } from '../../../src/system.ts';
import { workspaceCounts } from '../../../src/workspace.ts';
import { asUser, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { scenarioLedger } from '../engine/scenario-kit.ts';
import type { Ledger } from '../engine/scenario-kit.ts';

const SCENARIO = 'two-bank-nov-2026';

type IngestSmsResult = Awaited<ReturnType<typeof ingestSms>>;

export async function counts(user: TestUser): Promise<Record<string, number>> {
  const result = await asUser(user, async (ctx) => workspaceCounts(ctx));
  return Object.fromEntries([...result.wiped, ...result.kept].map((t) => [t.table, t.rows]));
}

/** The scenario's SMS only (no statements), sent by the owner's phone as they arrived. */
export async function smsOnlyOwner(label: string): Promise<{ ledger: Ledger; device: string }> {
  const ledger = await scenarioLedger(label);
  const device = await asUser(ledger.user, async (ctx) => createDevice(ctx, 'Phone'));
  for (const m of await loadSms(SCENARIO)) {
    // oxlint-disable-next-line no-await-in-loop -- SMS arrive one after another
    await asUser(
      ledger.user,
      async (ctx) =>
        ingestSms(ctx, {
          text: m.text,
          sender: m.sender,
          receivedAt: m.received_at,
          via: 'shortcut',
          deviceId: device.item.id,
        }),
      { actor: { type: 'device', id: device.item.id }, now: new Date(m.received_at) },
    );
  }
  return { ledger, device: device.token };
}

/**
 * Where each stored SMS landed, by fingerprint: its status, the phone that sent it, the money
 * lines of the transaction it made, and the account of the event it recorded.
 */
export async function landed(user: TestUser): Promise<Record<string, unknown>> {
  return asUser(user, async (ctx) => {
    const rows = await ctx.tx<
      {
        fingerprint: string;
        status: string;
        device_id: string | null;
        money: unknown;
        event_account: string | null;
      }[]
    >`
      select o.fingerprint, o.status::text as status, o.device_id,
             (select coalesce(json_agg(json_build_object('account', a.name, 'minor', l.amount_minor,
                                                         'currency', l.currency, 'state', t.state)
                                       order by a.name, l.amount_minor), '[]'::json)
              from nett.evidence e
              join nett.transactions t on t.id = e.transaction_id
              join nett.ledger_lines l on l.transaction_id = e.transaction_id
              join nett.accounts a on a.id = l.account_id
              where e.original_id = o.id and a.kind in ('bank', 'credit_card', 'wallet')) as money,
             (select a.name from nett.sms_events s join nett.accounts a on a.id = s.account_id
              where s.original_id = o.id) as event_account
      from nett.originals o where o.kind = 'sms' order by o.fingerprint`;
    return Object.fromEntries(rows.map(({ fingerprint, ...rest }) => [fingerprint, rest]));
  });
}

/** Only the entries of `before` whose fingerprint is still stored in `after`. */
export function stillStored(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): Record<string, unknown> {
  return Object.fromEntries(Object.entries(before).filter(([fingerprint]) => fingerprint in after));
}

export async function storedSms(user: TestUser): Promise<number> {
  const [row] = await testSql()<{ n: number }[]>`
    select count(*)::int as n from nett.originals where owner_id = ${user.userId} and kind = 'sms'`;
  return row?.n ?? 0;
}

/** The replay's outcomes: all stored again or before the start, and how many in all. */
export function replayOutcomes(report: ResetReport): { backOrBeforeStart: boolean; total: number } {
  const entries = Object.entries(report.replay ?? {});
  return {
    backOrBeforeStart: entries.every(
      ([key]) => key.startsWith('accepted:') || key === 'dropped:before_start',
    ),
    total: entries.reduce((sum, [, n]) => sum + n, 0),
  };
}

/** 'applied', or what the run was rejected with. */
export async function settled(run: Promise<unknown>): Promise<string> {
  try {
    await run;
    return 'applied';
  } catch (error) {
    return String(error);
  }
}

/** A ComBank card purchase after the start, as the phone sends it live. */
const LIVE = {
  text: 'Dear Cardholder, Purchase at SAMPLE LATE KIOSK COLOMBO 05 LK for LKR 450.00 on 03/12/26 09:15 AM has been authorised on your debit card ending #1234.',
  sender: 'COMBANK',
  receivedAt: '2026-12-03T09:16:00+05:30',
};

/** What the ingest endpoint does with the phone's request: the token lookup, then ingest as the phone. */
async function sendFromPhone(user: TestUser, token: string): Promise<IngestSmsResult | null> {
  const phone = await resolveDeviceToken(testSql(), token);
  if (phone === null) return null;
  return asUser(user, async (ctx) => ingestSms(ctx, { ...LIVE, via: 'shortcut', deviceId: phone.deviceId }), {
    actor: { type: 'device', id: phone.deviceId },
  });
}

async function waitingOn(pid: number): Promise<number> {
  const [row] = await testSql()<{ n: number }[]>`
    select count(*)::int as n from pg_stat_activity where ${pid}::int = any(pg_blocking_pids(pid))`;
  return row?.n ?? 0;
}

/** Whether another connection comes to wait on this backend's transaction (watched for up to 5 s). */
async function blockedBy(pid: number): Promise<boolean> {
  try {
    await vi.waitFor(
      async () => {
        if ((await waitingOn(pid)) === 0) throw new Error('nobody is waiting on the run yet');
      },
      { timeout: 5000, interval: 50 },
    );
    return true;
  } catch {
    return false;
  }
}

/** The account the live SMS landed on, if it was stored. */
async function liveAccount(user: TestUser): Promise<string | null> {
  const fingerprint = await sha256Hex(smsFingerprintSource(LIVE.sender, LIVE.text, LIVE.receivedAt));
  const [row] = await testSql()<{ account: string }[]>`
    select a.name as account from nett.originals o
    join nett.evidence e on e.original_id = o.id
    join nett.ledger_lines l on l.transaction_id = e.transaction_id
    join nett.accounts a on a.id = l.account_id and a.kind = 'bank'
    where o.owner_id = ${user.userId} and o.fingerprint = ${fingerprint}`;
  return row?.account ?? null;
}

/**
 * The phone sends one SMS right after the wipe, while the run's transaction is still open. `hooks`
 * go to the run; `outcome` says, after it, whether the phone had to wait for the run, what ingest
 * answered and where the SMS landed.
 */
export function phoneDuringRun(
  user: TestUser,
  token: string,
): {
  hooks: ResetHooks;
  outcome: () => Promise<{ waited: boolean; live: unknown[]; account: string | null }>;
} {
  let sent: Promise<IngestSmsResult | null> = Promise.resolve(null);
  let waited = false;
  return {
    hooks: {
      afterWipe: async (ctx) => {
        const [self] = await ctx.tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
        sent = sendFromPhone(user, token);
        waited = await blockedBy(self?.pid ?? 0);
      },
    },
    outcome: async () => {
      const live = await sent;
      return { waited, live: [live?.status, live?.detail?.outcome], account: await liveAccount(user) };
    },
  };
}
