/**
 * What reads a statement file (ARCHITECTURE §5.2 step 1, D-131): a registered plug-in first, then
 * one of the person's learned templates; never the model. And the two endings before routing: a
 * file nothing reads (`failed`, today's words) and a learned file that failed a check (`held`, with
 * the rule, the row and the difference).
 */
import type { FormatFailure } from '@nett/core/formats/checks.ts';
import type { BankParser, ParsedStatement } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import type { ImportResult, ImportStatementInput } from '../contracts.ts';
import { readLearnedStatement } from '../formats/statements.ts';
import { markUsed } from '../formats/templates.ts';
import { selfCheckResult } from './import-result.ts';
import { finish, insertImport, setOriginalStatus } from './import-store.ts';
import { detectStatement, learnedParser } from './parsers.ts';
import type { Places, Profile } from './places.ts';

/** Today's words for a file no plug-in and no saved template reads (the app API's fixture pins them). */
export const UNSUPPORTED_MESSAGE = 'This file is not a statement Nett can read yet.';

/** What read the file: a plug-in, or one of the person's learned templates (D-131). */
export interface Reading {
  parser: BankParser;
  file: ParsedStatement;
  /** The account a learned file is for when it names none: the account it was learned for. */
  accountId?: string;
}

/** A file nothing reads: the original is kept, the import `failed` with words for the person. */
export async function failedImport(
  ctx: Ctx,
  originalId: string,
  why: { bankCode: string; message: string },
): Promise<ImportResult> {
  await setOriginalStatus(ctx, originalId, 'failed', { parser: why.bankCode, error: why.message });
  const id = await insertImport(ctx, {
    originalId,
    accountId: null,
    bankCode: why.bankCode,
    format: 'unknown',
    statement: null,
    status: 'failed',
    selfCheck: null,
    ledgerClosing: null,
    difference: null,
    heldReason: { kind: 'unsupported', message: why.message },
    summary: null,
  });
  return finish(ctx, id);
}

/** A file a learned template read, or was being learned from, that failed a check (D-131). */
export interface CheckHold {
  bankCode: string;
  format: string;
  failure: FormatFailure;
  /** What the template read, when it got that far. */
  statement: ParsedStatement | null;
}

/** Held with the rule, the file's row and, for the running balance or closing, the difference. */
export async function heldByCheck(
  ctx: Ctx,
  originalId: string,
  hold: CheckHold,
  currency: string,
): Promise<ImportResult> {
  const { failure, statement } = hold;
  await setOriginalStatus(ctx, originalId, 'failed', {
    parser: 'learned',
    format: hold.format,
    check: failure.check,
  });
  const check = failure.selfCheck;
  const id = await insertImport(ctx, {
    originalId,
    accountId: null,
    bankCode: hold.bankCode,
    format: hold.format,
    statement,
    status: 'held',
    selfCheck:
      check === undefined
        ? null
        : selfCheckResult({ ok: false, rowsChecked: statement?.rows.length ?? 0, failure: check }, currency),
    ledgerClosing: null,
    difference: check?.difference ?? null,
    heldReason: {
      kind: 'format_check_failed',
      message: failure.message,
      check: failure.check,
      line: failure.line ?? null,
    },
    summary: null,
  });
  return finish(ctx, id);
}

/** The `format` a learned template's import records. */
export function learnedFormat(template: { container: string; schema: number }): string {
  return `learned-${template.container}-v${template.schema}`;
}

export type ReadOutcome = { kind: 'read'; reading: Reading } | { kind: 'done'; result: ImportResult };

async function readLearned(
  ctx: Ctx,
  file: { input: ImportStatementInput; originalId: string },
  loaded: { places: Places; profile: Profile },
): Promise<ReadOutcome> {
  const { input, originalId } = file;
  const learned = await readLearnedStatement(
    ctx,
    { bytes: input.bytes, ...(input.accountId === undefined ? {} : { accountId: input.accountId }) },
    loaded,
  );
  if (learned === null) {
    return {
      kind: 'done',
      result: await failedImport(ctx, originalId, { bankCode: 'unknown', message: UNSUPPORTED_MESSAGE }),
    };
  }
  if (learned.kind === 'failed') {
    const hold = {
      bankCode: learned.row.bankCode,
      format: learnedFormat(learned.row.template),
      failure: learned.failure,
      statement: learned.statement,
    };
    const currency = learned.statement?.currency ?? loaded.profile.baseCurrency;
    return { kind: 'done', result: await heldByCheck(ctx, originalId, hold, currency) };
  }
  await markUsed(ctx, learned.row.id);
  const namesNoAccount = learned.statement.account.value === '';
  return {
    kind: 'read',
    reading: {
      parser: learnedParser(learned.row.bankCode),
      file: learned.statement,
      ...(namesNoAccount && learned.row.accountId !== null ? { accountId: learned.row.accountId } : {}),
    },
  };
}

/** The file read by a plug-in or a learned template, or the import it already ended as. */
export async function readStatementFile(
  ctx: Ctx,
  file: { input: ImportStatementInput; originalId: string },
  loaded: { places: Places; profile: Profile },
): Promise<ReadOutcome> {
  const { input, originalId } = file;
  const plugin = detectStatement(input.fileName, input.bytes);
  if (plugin === null) return readLearned(ctx, file, loaded);
  const parsed = plugin.parseStatement(input.fileName, input.bytes);
  if (parsed.ok) return { kind: 'read', reading: { parser: plugin, file: parsed.statement } };
  const message = `Could not read the ${plugin.displayName} statement: ${parsed.error}`;
  return {
    kind: 'done',
    result: await failedImport(ctx, originalId, { bankCode: plugin.bankCode, message }),
  };
}
