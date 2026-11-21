/**
 * Checks of a replayed scenario against its expected.json. Each returns the list of what differs
 * (empty when the engine agrees), so a failure names exactly which fact is off.
 */
import { isOtp } from '@nett/core/parsers/index.ts';
import type { ImportResult, TransactionDetail } from '../../../src/contracts.ts';
import { getTransaction } from '../../../src/transactions.ts';
import { asUser } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { balanceOf } from './helpers.ts';
import { loadExpected, rowTransaction, smsTransaction } from './scenario-kit.ts';
import type { ExpectedJson, Ledger, Replayed } from './scenario-kit.ts';

type Held = ExpectedJson['heldImports'][number];

function heldMatches(h: Held, result: ImportResult | undefined): boolean {
  if (result?.status !== 'held' || result.heldReason?.kind !== h.reason) return false;
  const reason = result.heldReason;
  if (reason.kind === 'opening_mismatch') {
    return (
      reason.statementOpening.minor === h.statementOpeningMinor &&
      reason.ledgerVerifiedBalance.minor === h.ledgerVerifiedMinor &&
      reason.ledgerVerifiedAsOf === h.ledgerVerifiedAsOf &&
      reason.difference.minor === h.differenceMinor
    );
  }
  const failure = result.selfCheck?.failure;
  if (h.row === undefined) return true;
  return (
    failure?.kind === 'row_balance' &&
    failure.seq === h.row.seq &&
    failure.expected.minor === h.row.expectedMinor &&
    failure.printed.minor === h.row.printedMinor &&
    failure.difference.minor === h.differenceMinor
  );
}

/** Statement imports: reconciled to the cent and verified to the period end, or held exactly as expected. */
export async function checkImports(ledger: Ledger, replayed: Replayed, scenario: string): Promise<string[]> {
  const exp = await loadExpected(scenario);
  const problems: string[] = [];
  for (const s of exp.statements) {
    const result = replayed.imports.get(`${scenario}/${s.file}`);
    const held = exp.heldImports.find((h) => h.file === s.file);
    const ok = held
      ? heldMatches(held, result)
      : result?.status === 'reconciled' &&
        result.ledgerClosing?.minor === s.closingMinor &&
        result.verifiedAsOf === s.periodEnd;
    if (!ok) problems.push(`${s.file}: ${result?.status} ${JSON.stringify(result?.heldReason)}`);
  }
  for (const bank of ['combank', 'sampath'] as const) {
    const last = exp.statements.findLast(
      (s) => s.bank === bank && !exp.heldImports.some((h) => h.file === s.file),
    );
    // oxlint-disable-next-line no-await-in-loop -- two places
    const { cleared } = await balanceOf(ledger.user, ledger[bank]);
    if (last && cleared !== last.closingMinor) {
      problems.push(`${bank} cleared ${cleared} != ${last.closingMinor}`);
    }
  }
  return problems;
}

/** OTPs are never stored. */
export async function checkOtps(ledger: Ledger): Promise<string[]> {
  const bodies = await asUser(
    ledger.user,
    async (ctx) => ctx.tx<{ body: string }[]>`select body from nett.originals where kind = 'sms'`,
  );
  return bodies.filter((b) => isOtp(b.body)).map((b) => `stored an OTP: ${b.body.slice(0, 16)}…`);
}

/** SMS estimates confirmed by their rows (one transaction, no duplicate); missed SMS created from the statement. */
export async function checkMatches(ledger: Ledger, replayed: Replayed, scenario: string): Promise<string[]> {
  const exp = await loadExpected(scenario);
  const matched = await Promise.all(
    exp.smsMatches.map(async (m) => {
      const fromSms = smsTransaction(replayed, scenario, m.sms);
      const fromRow = await rowTransaction(ledger.user, m.row);
      return fromSms !== null && fromSms === fromRow
        ? []
        : [`sms ${m.sms.index} vs row ${m.row.file}#${m.row.seq}`];
    }),
  );
  const missed = await Promise.all(
    exp.missedSms.map(async (r) =>
      (await rowTransaction(ledger.user, r)) === null ? [`row ${r.file}#${r.seq} missing`] : [],
    ),
  );
  return [...matched.flat(), ...missed.flat()];
}

async function detailOf(user: TestUser, id: string | null): Promise<TransactionDetail | null> {
  return id === null ? null : asUser(user, async (ctx) => getTransaction(ctx, id));
}

/** Own transfers are one transaction across both banks with their fee linked; ATM cash and fees split. */
export async function checkMovements(ledger: Ledger, scenario: string): Promise<string[]> {
  const exp = await loadExpected(scenario);
  const transfers = await Promise.all(
    exp.ownTransfers.map(async (t) => {
      const [from, to, fee] = await Promise.all([
        rowTransaction(ledger.user, t.from),
        rowTransaction(ledger.user, t.to),
        t.fee === null ? Promise.resolve(null) : rowTransaction(ledger.user, t.fee),
      ]);
      const feeDetail = await detailOf(ledger.user, fee);
      const linked =
        t.fee === null ||
        feeDetail?.links.some((l) => l.kind === 'fee_of' && l.transactionId === from) === true;
      return from !== null && from === to && linked ? [] : [`transfer ${t.from.description}`];
    }),
  );
  const atms = await Promise.all(
    exp.atmWithdrawals.map(async (a) => {
      const detail = await detailOf(ledger.user, await rowTransaction(ledger.user, a.row));
      const cash = detail?.lines.find((l) => l.accountKind === 'cash')?.amount.minor;
      const fee = detail?.lines.find((l) => l.accountName === 'Bank fees')?.amount.minor ?? 0;
      const folded = a.row.amountMinor === -(a.cashMinor + a.feeMinor);
      return cash === a.cashMinor && (!folded || fee === a.feeMinor)
        ? []
        : [`ATM ${a.row.description}: cash ${cash}, fee ${fee}`];
    }),
  );
  return [...transfers.flat(), ...atms.flat()];
}

/** FX replaced by the posted amount, refunds linked, never-posted flagged, cancels void, declines linked. */
export async function checkOutcomes(ledger: Ledger, replayed: Replayed, scenario: string): Promise<string[]> {
  const exp = await loadExpected(scenario);
  const sms = async (ref: Parameters<typeof smsTransaction>[2]) =>
    detailOf(ledger.user, smsTransaction(replayed, scenario, ref));
  const checks = await Promise.all([
    ...exp.fx.map(async (f) => {
      const d = await sms(f.sms);
      return d?.amount.minor === -f.postedMinor && d.original?.currency === 'USD'
        ? null
        : `fx ${f.row.description}`;
    }),
    ...exp.refunds.map(async (r) => {
      const [refund, original] = await Promise.all([
        rowTransaction(ledger.user, r.refund),
        rowTransaction(ledger.user, r.original),
      ]);
      const d = await detailOf(ledger.user, refund);
      return d?.links.some((l) => l.kind === 'refund_of' && l.transactionId === original) === true
        ? null
        : `refund ${r.refund.description}`;
    }),
    ...exp.neverPosted.map(async (n) => {
      const d = await sms(n.sms);
      return d?.state === 'needs_review' && d.reviewReason === 'never_posted'
        ? null
        : `never posted ${n.merchant}`;
    }),
    ...exp.cancelled.map(async (c) => {
      const d = await sms(c.auth);
      return d?.state === 'void' ? null : `cancelled ${c.auth.index}`;
    }),
    ...exp.declinedThenRetried.map(async (x) => {
      const d = await sms(x.retry);
      return d?.events.some((e) => e.kind === 'declined') === true ? null : `decline ${x.decline.index}`;
    }),
  ]);
  return checks.filter((c): c is string => c !== null);
}

/** Open questions by kind. */
export async function openKinds(user: TestUser): Promise<Record<string, number>> {
  const rows = await asUser(
    user,
    async (ctx) =>
      ctx.tx<
        { kind: string; n: number }[]
      >`select kind, count(*)::int as n from nett.questions where status = 'open' group by kind`,
  );
  return Object.fromEntries(rows.map((r) => [r.kind, r.n]));
}

/** Open questions by kind that the given expected questions add. */
export function countOpen(
  questions: readonly { kind: string; endState: string }[],
  start: Record<string, number> = {},
): Record<string, number> {
  const out = { ...start };
  for (const q of questions) {
    if (q.endState === 'open') out[q.kind] = (out[q.kind] ?? 0) + 1;
  }
  return out;
}
