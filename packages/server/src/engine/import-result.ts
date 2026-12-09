/** ImportResult read model: built from a statement_imports row (what the UI and MCP show). */
import type { ImportCounts, ImportHold, SelfCheck } from '@nett/core/reconcile/index.ts';
import type { Ctx } from '../db.ts';
import type {
  HeldReason,
  ImportResult,
  ImportStatusView,
  ImportSummary,
  SelfCheckResult,
} from '../contracts.ts';
import { toDate, toDateOrNull, toInstant, toMinor, toMinorOrNull } from './rows.ts';

export interface ImportDbRow {
  id: string;
  account_id: string | null;
  account_name: string | null;
  bank_code: string;
  format: string;
  currency: string | null;
  period_start: Date | null;
  period_end: Date | null;
  opening_minor: unknown;
  closing_minor: unknown;
  status: ImportResult['status'];
  self_check: unknown;
  ledger_closing_minor: unknown;
  difference_minor: unknown;
  held_reason: HeldReason | null;
  summary: unknown;
  created_at: Date;
}

export const IMPORT_COLUMNS = `
  i.id, i.account_id, a.name as account_name, i.bank_code, i.format, i.currency, i.period_start, i.period_end,
  i.opening_minor, i.closing_minor, i.status, i.self_check, i.ledger_closing_minor, i.difference_minor,
  i.held_reason, i.summary, i.created_at`;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Stored self_check is a SelfCheckResult, or {} when the file never got that far. */
function isSelfCheck(value: unknown): value is SelfCheckResult {
  return isRecord(value) && typeof value.ok === 'boolean' && typeof value.rowsChecked === 'number';
}

/** A stored summary. Imports stored before profiles.track_from existed have no beforeStart. */
type StoredSummary = Omit<ImportSummary, 'beforeStart'> & { beforeStart?: number };

/** Stored summary is an ImportSummary, or {} for failed / unrouted imports. */
function isSummary(value: unknown): value is StoredSummary {
  return isRecord(value) && typeof value.rows === 'number' && typeof value.created === 'number';
}

export function resultFromRow(r: ImportDbRow): ImportResult {
  const currency = r.currency?.trim() ?? null;
  const money = (v: unknown) => {
    const minor = toMinorOrNull(v);
    return minor === null || currency === null ? null : { minor, currency };
  };
  return {
    importId: r.id,
    status: r.status,
    account: r.account_id === null ? null : { id: r.account_id, name: r.account_name ?? '' },
    bankCode: r.bank_code === 'unknown' ? null : r.bank_code,
    format: r.format === 'unknown' ? null : r.format,
    periodStart: toDateOrNull(r.period_start),
    periodEnd: toDateOrNull(r.period_end),
    opening: money(r.opening_minor),
    closing: money(r.closing_minor),
    ledgerClosing: money(r.ledger_closing_minor),
    difference: money(r.difference_minor),
    selfCheck: isSelfCheck(r.self_check) ? r.self_check : null,
    heldReason: r.held_reason,
    summary: isSummary(r.summary) ? { ...r.summary, beforeStart: r.summary.beforeStart ?? 0 } : null,
    verifiedAsOf: r.status === 'reconciled' ? toDateOrNull(r.period_end) : null,
    createdAt: toInstant(r.created_at),
  };
}

/**
 * The one rule for which imports people see. A held import is taken over when the same file (the
 * same original) is imported again later and reconciles: the "ask" steps of learned formats do that
 * (the account a file doesn't name, dates that read two ways, learning a layout again; D-131).
 * statement_imports is insert-only, so the held row stays; reads for people show the reconciled one.
 * A held import whose own file never reconciled keeps showing. `i` is the import, as in
 * IMPORT_COLUMNS. A file that reconciled is a duplicate from then on (storeOriginal), so no held row
 * of it comes after; `created_at` still bounds the rule to imports made after the hold.
 */
const TAKEN_OVER_BY = `from nett.statement_imports later
  where i.status = 'held' and later.original_id = i.original_id
    and later.status = 'reconciled' and later.created_at > i.created_at`;

/** Imports people see: not a held one a later reconcile took over. A condition on alias `i`. */
const SHOWN = `not exists (select 1 ${TAKEN_OVER_BY})`;

/** SHOWN, for a count of the imports people see (Start over's), over `nett.statement_imports i`. */
export const SHOWN_IMPORTS_CONDITION = SHOWN;

/** The import people see for `i`: the first reconcile that took it over, else `i` itself. */
const SHOWN_ID = `coalesce((select later.id ${TAKEN_OVER_BY} order by later.created_at, later.id limit 1), i.id)`;

/**
 * One import as people see it: a held import a later reconcile took over answers with that
 * reconciled import (its own id and status), as a duplicate file answers with the import it
 * duplicates. Null when there is no such import (or it is another person's).
 */
export async function loadImportRow(ctx: Ctx, importId: string): Promise<ImportDbRow | null> {
  const rows = await ctx.tx.unsafe<ImportDbRow[]>(
    `with shown as (select ${SHOWN_ID} as id from nett.statement_imports i where i.id = $1)
     select ${IMPORT_COLUMNS}
     from shown join nett.statement_imports i on i.id = shown.id left join nett.accounts a on a.id = i.account_id`,
    [importId],
  );
  return rows[0] ?? null;
}

/** The latest imports people see, newest first; a hold a later reconcile took over takes no place. */
export async function loadRecentImportRows(ctx: Ctx, limit: number): Promise<ImportDbRow[]> {
  return ctx.tx.unsafe<ImportDbRow[]>(
    `select ${IMPORT_COLUMNS} from nett.statement_imports i left join nett.accounts a on a.id = i.account_id
     where ${SHOWN}
     order by i.created_at desc, i.id limit $1`,
    [limit],
  );
}

/** Contract shape of the planner's self-check (Money instead of bare minor units). */
export function selfCheckResult(check: SelfCheck, currency: string): SelfCheckResult {
  const m = (minor: number) => ({ minor, currency });
  const f = check.failure;
  if (!f) return { ok: check.ok, rowsChecked: check.rowsChecked };
  return {
    ok: check.ok,
    rowsChecked: check.rowsChecked,
    failure:
      f.kind === 'row_balance'
        ? { ...f, expected: m(f.expected), printed: m(f.printed), difference: m(f.difference) }
        : { kind: 'closing', expected: m(f.expected), printed: m(f.printed), difference: m(f.difference) },
  };
}

/** Contract HeldReason for a planner hold, plus the ledger closing and difference to store. */
export function heldReasonOf(
  hold: ImportHold,
  currency: string,
): { reason: HeldReason; ledgerClosing: number | null; difference: number | null } {
  const m = (minor: number) => ({ minor, currency });
  switch (hold.kind) {
    case 'self_check_failed': {
      return {
        reason: { kind: hold.kind, message: hold.message },
        ledgerClosing: null,
        difference: hold.failure?.difference ?? null,
      };
    }
    case 'opening_mismatch': {
      return {
        reason: {
          kind: 'opening_mismatch',
          message: hold.message,
          statementOpening: m(hold.statementOpening),
          ledgerVerifiedBalance: m(hold.ledgerVerifiedBalance),
          ledgerVerifiedAsOf: hold.ledgerVerifiedAsOf ?? 'never',
          difference: m(hold.difference),
        },
        ledgerClosing: hold.ledgerVerifiedBalance,
        difference: hold.difference,
      };
    }
    case 'older_than_verified': {
      return { reason: hold, ledgerClosing: null, difference: null };
    }
    case 'currency_mismatch': {
      return {
        reason: { kind: 'currency_mismatch', message: hold.message },
        ledgerClosing: null,
        difference: null,
      };
    }
    default: {
      throw new TypeError('unknown hold');
    }
  }
}

/** The import's counts, and how many rows before the first day Nett counts were left out. */
export function summaryOf(counts: ImportCounts, beforeStart = 0): ImportSummary {
  return { ...counts, beforeStart };
}

/** Verification per statement place: verified to, estimated since, pending lines. */
export async function loadAccountStatus(ctx: Ctx): Promise<ImportStatusView['accounts']> {
  const accounts = await ctx.tx<
    { id: string; name: string; as_of: Date | null; pending_count: unknown; estimated_since: Date | null }[]
  >`
    select a.id, a.name, cp.as_of,
           (select count(*) from nett.ledger_lines l join nett.transactions t on t.id = l.transaction_id
             where l.account_id = a.id and l.clear_state = 'pending' and t.state <> 'void') as pending_count,
           (select min(t.purchase_date) from nett.ledger_lines l join nett.transactions t on t.id = l.transaction_id
             where l.account_id = a.id and l.clear_state = 'pending' and t.state <> 'void'
               and (cp.as_of is null or t.purchase_date > cp.as_of)) as estimated_since
    from nett.accounts a left join nett.latest_checkpoints cp on cp.account_id = a.id
    where a.kind in ('bank', 'credit_card') and a.archived_at is null
    order by a.sort_order, a.name, a.id`;
  return accounts.map((a) => ({
    id: a.id,
    name: a.name,
    verifiedAsOf: a.as_of === null ? null : toDate(a.as_of),
    estimatedSince: a.estimated_since === null ? null : toDate(a.estimated_since),
    pendingCount: toMinor(a.pending_count),
  }));
}
