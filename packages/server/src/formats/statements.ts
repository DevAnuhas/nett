/**
 * Reading a statement with the person's saved templates (docs/learned-formats.md §8.1, step 1):
 * deterministic, inside the import's transaction, no model. The first template whose header the
 * file has reads it, then every validation rule runs. A template that matches but fails holds the
 * import; it never falls through to another reading.
 */
import { applyStatementTemplate } from '@nett/core/formats/apply.ts';
import type { FormatFailure } from '@nett/core/formats/checks.ts';
import { readStatementTable } from '@nett/core/formats/read.ts';
import type { StatementTable } from '@nett/core/formats/table.ts';
import { validateLearnedStatement } from '@nett/core/formats/validate.ts';
import { dateInZone } from '@nett/core/ledger/dates.ts';
import type { ParsedStatement } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import { currencyOf } from '../engine/places.ts';
import type { Places, Profile } from '../engine/places.ts';
import { activeStatementTemplates } from './templates.ts';
import type { TemplateRow } from './templates.ts';

export type LearnedRead =
  | { kind: 'read'; row: TemplateRow; statement: ParsedStatement }
  | { kind: 'failed'; row: TemplateRow; failure: FormatFailure; statement: ParsedStatement | null };

/** The currency a template that names none reads in: the chosen account's, else the template's account's. */
function accountCurrency(
  row: TemplateRow,
  ctx: { places: Places; profile: Profile; accountId?: string },
): string {
  const id = ctx.accountId ?? row.accountId;
  const place = id === null || id === undefined ? undefined : ctx.places.byId.get(id);
  return place === undefined ? ctx.profile.baseCurrency : currencyOf(place);
}

function readWith(
  row: TemplateRow,
  table: StatementTable,
  ctx: { places: Places; profile: Profile; accountId?: string; today: string },
): LearnedRead | null {
  const read = applyStatementTemplate(row.template, table, {
    bankCode: row.bankCode,
    accountCurrency: accountCurrency(row, ctx),
  });
  if (!read.ok) {
    return read.reason === 'no_match'
      ? null
      : { kind: 'failed', row, failure: read.failure, statement: null };
  }
  const failure = validateLearnedStatement(read.statement, read.facts, { today: ctx.today });
  return failure === null
    ? { kind: 'read', row, statement: read.statement }
    : { kind: 'failed', row, failure, statement: read.statement };
}

/** The file read by the first saved template it matches; null when none matches (or none exists). */
export async function readLearnedStatement(
  ctx: Ctx,
  file: { bytes: Uint8Array; accountId?: string },
  loaded: { places: Places; profile: Profile },
): Promise<LearnedRead | null> {
  const rows = await activeStatementTemplates(ctx);
  if (rows.length === 0) return null;
  const table = await readStatementTable(file.bytes);
  if (!table.ok) return null;
  const today = dateInZone(ctx.now, loaded.profile.timeZone);
  const scope = { ...loaded, today, ...(file.accountId === undefined ? {} : { accountId: file.accountId }) };
  for (const row of rows) {
    const read = readWith(row, table.table, scope);
    if (read !== null) return read;
  }
  return null;
}
