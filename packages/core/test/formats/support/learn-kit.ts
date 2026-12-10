/**
 * The learn path in tests (docs/learned-formats.md §1, §4): sample, a recorded synthetic answer,
 * resolve, infer and apply, validate. Shared by the format tests.
 */
import { completeAndApply } from '../../../src/formats/apply.ts';
import type { ApplyFacts, ApplyResult } from '../../../src/formats/apply.ts';
import type { FormatFailure } from '../../../src/formats/checks.ts';
import type { DateOrder } from '../../../src/formats/dates.ts';
import { statementSample } from '../../../src/formats/sample.ts';
import { resolveStatementTemplate } from '../../../src/formats/statement-template.ts';
import type { StatementLayoutOutput, StatementTemplate } from '../../../src/formats/statement-template.ts';
import { readSpreadsheetTable } from '../../../src/formats/table.ts';
import type { StatementTable } from '../../../src/formats/table.ts';
import { validateLearnedStatement } from '../../../src/formats/validate.ts';
import type { ParsedStatement } from '../../../src/types.ts';

export const TODAY = '2026-12-09';
export const OPTS = { bankCode: 'samplebank', accountCurrency: 'LKR' };

export type AccountKind = Parameters<typeof completeAndApply>[3]['accountKind'];

export function tableOf(bytes: Uint8Array): StatementTable {
  const read = readSpreadsheetTable(bytes);
  if (!read.ok) throw new Error(`${read.error}: ${read.detail}`);
  return read.table;
}

export function failureOf(result: ApplyResult): FormatFailure | null {
  if (result.ok) return validateLearnedStatement(result.statement, result.facts, { today: TODAY });
  return result.reason === 'failed' ? result.failure : null;
}

export interface Learned {
  template: StatementTemplate | null;
  result: ApplyResult;
  failure: FormatFailure | null;
}

/** The learn path on a table: sample, the recorded answer, resolve, infer and apply, validate. */
export function learnTable(
  table: StatementTable,
  answer: StatementLayoutOutput,
  opts: { kind?: AccountKind; dateOrder?: DateOrder; cardOwed?: boolean } = {},
): Learned {
  const sample = statementSample(table);
  if (sample === null) throw new Error('no sample');
  const resolved = resolveStatementTemplate(answer, sample, table);
  if (!resolved.ok) throw new Error(`${resolved.failure}: ${resolved.detail}`);
  const { template, result } = completeAndApply(resolved.draft, table, resolved.headerAt, {
    ...OPTS,
    accountKind: opts.kind ?? 'bank',
    ...(opts.dateOrder === undefined ? {} : { dateOrder: opts.dateOrder }),
    ...(opts.cardOwed === undefined ? {} : { cardOwed: opts.cardOwed }),
  });
  return { template, result, failure: failureOf(result) };
}

/** The learn path on a file's bytes. */
export function learn(
  bytes: Uint8Array,
  answer: StatementLayoutOutput,
  opts: { kind?: AccountKind; dateOrder?: DateOrder; cardOwed?: boolean } = {},
): Learned {
  return learnTable(tableOf(bytes), answer, opts);
}

export function passed(learned: Learned): {
  statement: ParsedStatement;
  facts: ApplyFacts;
  template: StatementTemplate;
} {
  if (!learned.result.ok) throw new Error(JSON.stringify(learned.result));
  if (learned.failure !== null) throw new Error(learned.failure.message);
  if (learned.template === null) throw new Error('no template');
  return { statement: learned.result.statement, facts: learned.result.facts, template: learned.template };
}
