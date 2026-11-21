/** Turns story slices into the real files (CSV, XLSX, sms.json) and indexes rows and SMS. */
import { writeComBankCsv } from '../../../packages/core/src/parsers/banks/combank/fixtures/statement.ts';
import { writeSampathXlsx } from '../../../packages/core/src/parsers/banks/sampath/fixtures/statement.ts';
import { getParser } from '../../../packages/core/src/parsers/index.ts';
import type { Minor, ParsedStatement } from '../../../packages/core/src/types.ts';
import type { ScenarioDef, StatementSlice } from './definitions.ts';
import type { RowRecord, RowRef, SmsRecord } from './model.ts';
import { ACCOUNTS } from './model.ts';
import type { Timeline } from './timeline.ts';
import { toLocal } from './timeline.ts';

export interface SlicedStatement {
  slice: StatementSlice;
  rows: RowRecord[];
  opening: Minor;
  closing: Minor;
  bytes: Uint8Array;
  /** Correct running balance after each row (what the file should print). */
  balances: Minor[];
  /** The file read back by its bank's plug-in (period, derived opening...). */
  parsed: ParsedStatement;
}

export interface SlicedScenario {
  def: ScenarioDef;
  story: Timeline;
  statements: SlicedStatement[];
  sms: SmsRecord[];
  smsJson: string;
  /** rowId -> where the row sits in this scenario's files. */
  rowRefs: Map<string, RowRef>;
}

/** Synthetic account holder printed on Sampath statements. */
const HOLDER = { name: 'A SAMPLE USER', address: '12 SAMPLE LANE, COLOMBO 05' };

function generatedAt(slice: StatementSlice): ReturnType<typeof toLocal> {
  const [date = '', time = ''] = (slice.generatedAt ?? `${slice.to} 23:00:00`).split(' ');
  return toLocal({ date, time });
}

function writeStatement(story: Timeline, slice: StatementSlice): SlicedStatement {
  const rows = story.rowsOf(slice.bank, slice.from, slice.to);
  if (rows.length === 0) throw new Error(`${slice.file}: no rows between ${slice.from} and ${slice.to}`);
  const opening = story.balanceBefore(slice.bank, slice.from);
  const balances: Minor[] = [];
  let running = opening;
  for (const r of rows) {
    running += r.amount;
    balances.push(running);
  }
  const { corrupt } = slice;
  const specRows: SpecRow[] = rows.map((r, seq) => ({
    txnDate: r.txnDate,
    ...(r.valueDate === undefined ? {} : { valueDate: r.valueDate }),
    description: r.description,
    amount: r.amount,
    ...(corrupt?.seq === seq ? { printedBalance: (balances[seq] ?? 0) + corrupt.deltaMinor } : {}),
  }));
  const out = writeFile(slice, opening, specRows);
  if (out.closing !== running) throw new Error(`${slice.file}: writer closing ${out.closing} != ${running}`);
  const parsed = getParser(slice.bank)?.parseStatement(slice.file, out.bytes);
  if (parsed?.ok !== true) throw new Error(`${slice.file}: does not parse (${parsed?.error ?? 'no parser'})`);
  return { slice, rows, opening, closing: running, bytes: out.bytes, balances, parsed: parsed.statement };
}

interface SpecRow {
  txnDate: string;
  valueDate?: string;
  description: string;
  amount: Minor;
  printedBalance?: Minor;
}

function writeFile(
  slice: StatementSlice,
  opening: Minor,
  rows: SpecRow[],
): { bytes: Uint8Array; closing: Minor } {
  if (slice.bank === 'combank') {
    return writeComBankCsv({ accountNumber: ACCOUNTS.combank.accountNumber, currency: 'LKR', opening, rows });
  }
  return writeSampathXlsx({
    accountNumber: ACCOUNTS.sampath.accountNumber,
    holderName: HOLDER.name,
    address: HOLDER.address,
    currency: 'LKR',
    periodStart: slice.from,
    periodEnd: slice.to,
    generatedAt: generatedAt(slice),
    opening,
    rows: rows.map(({ valueDate: _valueDate, ...r }) => r),
  });
}

export function sliceScenario(def: ScenarioDef, story: Timeline): SlicedScenario {
  const statements = def.statements.map((s) => writeStatement(story, s));
  const rowRefs = new Map<string, RowRef>();
  for (const st of statements) {
    for (const [seq, r] of st.rows.entries()) {
      rowRefs.set(r.id, {
        file: st.slice.file,
        seq,
        txnDate: r.txnDate,
        description: r.description,
        amountMinor: r.amount,
      });
    }
  }
  const sms = def.sms === null ? [] : story.smsBetween(def.sms.from, def.sms.to);
  const smsJson = `${JSON.stringify(
    sms.map((m) => ({ sender: m.sender, text: m.text, received_at: m.receivedAt })),
    null,
    2,
  )}\n`;
  return { def, story, statements, sms, smsJson, rowRefs };
}
