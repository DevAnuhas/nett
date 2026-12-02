/**
 * Self-verification of a generated story and its scenarios, using the real parsers: if the
 * fixtures and the parsers ever disagree, generation fails instead of shipping a wrong fixture.
 */
import { detectStatementParser, getParser, parseSms } from '../../../packages/core/src/parsers/index.ts';
import type { ParsedSms, RowClass } from '../../../packages/core/src/types.ts';
import { selfCheck } from '../../../packages/core/test/fixtures/self-check.ts';
import type { Bank, Fact } from './model.ts';
import { TIME_ZONE } from './model.ts';
import type { SlicedScenario } from './slice.ts';
import type { Timeline } from './timeline.ts';

function fail(message: string): never {
  throw new Error(`scenario verification failed: ${message}`);
}

function parsedSms(t: Timeline, smsId: string): ParsedSms {
  const m = t.smsById(smsId);
  return parseSms({ text: m.text, sender: m.sender, receivedAt: m.receivedAt, timeZone: TIME_ZONE }).parsed;
}

function classify(t: Timeline, rowId: string): RowClass {
  const row = t.rowById(rowId);
  const parser = getParser(row.bank);
  if (!parser) fail(`no parser for ${row.bank}`);
  return parser.classifyRow({
    seq: 0,
    txnDate: row.txnDate,
    valueDate: row.valueDate ?? null,
    description: row.description,
    amount: row.amount,
    balance: null,
  });
}

function expectSms(
  t: Timeline,
  smsId: string | undefined,
  type: ParsedSms['type'],
  what: string,
): ParsedSms | null {
  if (smsId === undefined) return null;
  const parsed = parsedSms(t, smsId);
  if (parsed.type !== type) {
    fail(`${what}: SMS parsed as ${parsed.type}, expected ${type}: ${t.smsById(smsId).text}`);
  }
  return parsed;
}

function expectRow(
  t: Timeline,
  rowId: string | undefined,
  kinds: RowClass['kind'][],
  what: string,
): RowClass | null {
  if (rowId === undefined) return null;
  const cls = classify(t, rowId);
  if (!kinds.includes(cls.kind)) {
    fail(
      `${what}: row "${t.rowById(rowId).description}" classified ${cls.kind}, expected ${kinds.join('/')}`,
    );
  }
  return cls;
}

function verifyPurchase(t: Timeline, f: Extract<Fact, { kind: 'purchase' }>): void {
  const sms = expectSms(t, f.smsId, 'card_purchase', f.id);
  if (sms?.type === 'card_purchase') {
    if (sms.merchant !== f.merchant) fail(`${f.id}: SMS merchant ${sms.merchant} != ${f.merchant}`);
    const want = f.original ?? { minor: f.amountMinor, currency: 'LKR' };
    if (sms.amount.minor !== want.minor || sms.amount.currency !== want.currency) {
      fail(`${f.id}: SMS amount mismatch`);
    }
  }
  const cls = expectRow(t, f.rowId, ['card_purchase', 'wallet'], f.id);
  if (cls && 'merchant' in cls && cls.merchant !== f.merchant) {
    fail(`${f.id}: row merchant ${cls.merchant} != ${f.merchant}`);
  }
  expectSms(t, f.cancelSmsId, 'cancelled', `${f.id} cancel`);
}

function verifyFact(t: Timeline, f: Fact): void {
  switch (f.kind) {
    case 'purchase': {
      verifyPurchase(t, f);
      return;
    }
    case 'refund': {
      expectRow(t, f.rowId, ['reversal'], f.id);
      return;
    }
    case 'fee_row': {
      expectRow(t, f.rowId, ['fee'], f.id);
      return;
    }
    case 'atm': {
      const sms = expectSms(t, f.smsId, 'atm_withdrawal', f.id);
      if (sms?.type === 'atm_withdrawal' && sms.feeFolded !== f.folded) fail(`${f.id}: feeFolded mismatch`);
      expectRow(t, f.rowId, ['atm_withdrawal'], f.id);
      return;
    }
    case 'own_transfer': {
      expectRow(t, f.fromRowId, ['transfer'], f.id);
      expectRow(t, f.toRowId, ['transfer'], f.id);
      return;
    }
    case 'decline': {
      expectSms(t, f.declineSmsId, 'declined', f.id);
      return;
    }
    case 'money_in': {
      expectSms(t, f.smsId, 'account_credit', f.id);
      expectRow(t, f.rowId, ['transfer'], f.id);
      return;
    }
    case 'money_out': {
      expectSms(t, f.smsId, 'transfer_out', f.id);
      expectRow(t, f.rowId, ['transfer'], f.id);
      return;
    }
    case 'interest':
    case 'tax':
    case 'cash_deposit': {
      expectRow(t, f.rowId, [f.kind], f.id);
      return;
    }
    case 'otp': {
      expectSms(t, f.smsId, 'otp', f.id);
      return;
    }
    default: {
      f satisfies never;
    }
  }
}

/** Rows a fact owns. Fee rows are owned by their fee_row fact; transfers and ATMs only point at them. */
function ownedRows(f: Fact): string[] {
  const ids = [
    'rowId' in f ? f.rowId : undefined,
    'fromRowId' in f ? f.fromRowId : undefined,
    'toRowId' in f ? f.toRowId : undefined,
  ];
  return ids.filter((id): id is string => id !== undefined);
}

/** Every row and SMS belongs to exactly one fact; balances never go negative. */
export function verifyStory(t: Timeline): void {
  for (const f of t.facts) verifyFact(t, f);
  const rowOwners = t.facts.flatMap(ownedRows);
  for (const row of t.rows) {
    const owners = rowOwners.filter((id) => id === row.id).length;
    if (owners !== 1) fail(`${t.name}: row "${row.description}" on ${row.txnDate} has ${owners} facts`);
  }
  for (const f of t.facts) {
    const fee = 'feeRowId' in f ? f.feeRowId : undefined;
    const owner = t.facts.find((o) => o.kind === 'fee_row' && o.rowId === fee);
    if (fee !== undefined && !owner) fail(`${f.id}: fee row has no fee_row fact`);
  }
  const smsOwners = t.facts.flatMap((f) => [
    'smsId' in f ? f.smsId : undefined,
    'cancelSmsId' in f ? f.cancelSmsId : undefined,
    'declineSmsId' in f ? f.declineSmsId : undefined,
  ]);
  for (const sms of t.sms) {
    if (smsOwners.filter((id) => id === sms.id).length !== 1) {
      fail(`${t.name}: SMS ${sms.id} is not owned by exactly one fact`);
    }
  }
  for (const bank of ['combank', 'sampath'] as const satisfies readonly Bank[]) {
    let running = t.openings[bank];
    for (const row of t.rowsOf(bank, '0000-01-01', '9999-12-31')) {
      running += row.amount;
      if (running < 0) fail(`${t.name}: ${bank} goes negative on ${row.txnDate} (${row.description})`);
    }
  }
}

/** The files of a scenario parse with the plug-in their content selects, and add up as intended. */
export function verifyScenario(sc: SlicedScenario): void {
  for (const st of sc.statements) {
    const parser = detectStatementParser(st.slice.file, st.bytes);
    if (parser?.bankCode !== st.slice.bank) {
      fail(`${sc.def.name}/${st.slice.file}: detected ${parser?.bankCode ?? 'nothing'}`);
    }
    const result = parser.parseStatement(st.slice.file, st.bytes);
    if (!result.ok) fail(`${sc.def.name}/${st.slice.file}: ${result.error} ${result.detail ?? ''}`);
    const { statement: s } = result;
    if (s.rows.length !== st.rows.length) {
      fail(`${sc.def.name}/${st.slice.file}: ${s.rows.length} rows, wrote ${st.rows.length}`);
    }
    if (s.opening !== st.opening || s.closing !== st.closing) {
      fail(`${sc.def.name}/${st.slice.file}: opening/closing mismatch`);
    }
    const check = selfCheck(s);
    const { corrupt } = st.slice;
    if (corrupt === undefined && !check.ok) fail(`${sc.def.name}/${st.slice.file}: not self-consistent`);
    if (
      corrupt !== undefined &&
      (check.ok ||
        check.kind !== 'row_balance' ||
        check.seq !== corrupt.seq ||
        check.difference !== corrupt.deltaMinor)
    ) {
      fail(`${sc.def.name}/${st.slice.file}: corruption not detected as intended`);
    }
  }
}
