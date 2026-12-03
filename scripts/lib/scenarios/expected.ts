/**
 * expected.json, computed from the story's facts (ARCHITECTURE.md §5 read literally). Questions
 * and people balances live in ./expected-questions.ts.
 */
import { convertMinor } from '../../../packages/core/src/money.ts';
import { parseSms } from '../../../packages/core/src/parsers/index.ts';
import type { ParsedSms } from '../../../packages/core/src/types.ts';
import {
  neverPostedFacts,
  peopleBalances,
  questions,
  questionsWithEarlierAnswers,
} from './expected-questions.ts';
import { questionGroups } from './expected-groups.ts';
import type { Refs } from './index-refs.ts';
import { appliedRow, buildRefs, rowRef, smsHere, smsRef } from './index-refs.ts';
import type { ExpectedJson, ExpectedStatement, Fact } from './model.ts';
import { ACCOUNTS, PEOPLE, TIME_ZONE } from './model.ts';
import type { SlicedScenario } from './slice.ts';

/** Default card rate the engine uses before it learns one (D-008): 346 LKR per USD. */
export const DEFAULT_USD_RATE_PPM = 346_000_000;

type Of<K extends Fact['kind']> = Extract<Fact, { kind: K }>;

function factsOf<K extends Fact['kind']>(r: Refs, kind: K): Of<K>[] {
  return r.sc.story.facts.filter((f): f is Of<K> => f.kind === kind);
}

function statements(r: Refs): ExpectedStatement[] {
  return r.sc.statements.map((st) => {
    const { parsed: s } = st;
    const { corrupt } = st.slice;
    const row = corrupt === undefined ? undefined : st.rows[corrupt.seq];
    const expectedBalance = corrupt === undefined ? 0 : (st.balances[corrupt.seq] ?? 0);
    return {
      file: st.slice.file,
      bank: st.slice.bank,
      format: s.format,
      account: { kind: 'account_number', value: s.account.value },
      periodStart: s.periodStart,
      periodEnd: s.periodEnd,
      openingMinor: s.opening,
      closingMinor: s.closing,
      openingDerived: s.openingDerived,
      rowCount: s.rows.length,
      selfCheck:
        corrupt === undefined || row === undefined
          ? { ok: true }
          : {
              ok: false,
              seq: corrupt.seq,
              txnDate: row.txnDate,
              description: row.description,
              expectedMinor: expectedBalance,
              printedMinor: expectedBalance + corrupt.deltaMinor,
              differenceMinor: corrupt.deltaMinor,
            },
    };
  });
}

function smsSummary(r: Refs): ExpectedJson['sms'] {
  if (r.sc.def.sms === null) return null;
  const byType: Partial<Record<ParsedSms['type'], number>> = {};
  for (const m of r.sc.sms) {
    const { parsed } = parseSms({
      text: m.text,
      sender: m.sender,
      receivedAt: m.receivedAt,
      timeZone: TIME_ZONE,
    });
    byType[parsed.type] = (byType[parsed.type] ?? 0) + 1;
  }
  return { file: 'sms.json', count: r.sc.sms.length, otpCount: byType.otp ?? 0, byType };
}

function smsMatches(r: Refs): ExpectedJson['smsMatches'] {
  const out: ExpectedJson['smsMatches'] = [];
  for (const f of r.sc.story.facts) {
    if (f.kind !== 'purchase' && f.kind !== 'atm' && f.kind !== 'money_in' && f.kind !== 'money_out') {
      continue;
    }
    const sms = smsRef(r, f.smsId);
    const row = appliedRow(r, f.rowId);
    if (sms !== null && row !== null) out.push({ sms, row });
  }
  return out.toSorted((a, b) => a.row.file.localeCompare(b.row.file) || a.row.seq - b.row.seq);
}

function fees(r: Refs): ExpectedJson['fees'] {
  const rows = factsOf(r, 'fee_row').flatMap((f) => {
    const ref = appliedRow(r, f.rowId);
    if (ref === null) return [];
    return [f.relatedPayee === undefined ? ref : { ...ref, relatedPayee: f.relatedPayee }];
  });
  const totals: ExpectedJson['fees']['totals'] = {};
  for (const st of r.sc.statements) totals[st.slice.file] = { count: 0, totalMinor: 0 };
  for (const row of rows) {
    const t = totals[row.file] ?? { count: 0, totalMinor: 0 };
    totals[row.file] = { count: t.count + 1, totalMinor: t.totalMinor - row.amountMinor };
  }
  const folded = factsOf(r, 'atm').flatMap((f) => {
    const row = appliedRow(r, f.rowId);
    return f.folded && row !== null
      ? [{ row, sms: smsRef(r, f.smsId), cashMinor: f.cashMinor, feeMinor: f.feeMinor }]
      : [];
  });
  return { rows: rows.toSorted((a, b) => a.file.localeCompare(b.file) || a.seq - b.seq), totals, folded };
}

function atmWithdrawals(r: Refs): ExpectedJson['atmWithdrawals'] {
  return factsOf(r, 'atm').flatMap((f) => {
    const row = appliedRow(r, f.rowId);
    if (row === null) return [];
    return [
      {
        row,
        sms: smsRef(r, f.smsId),
        cashMinor: f.cashMinor,
        feeMinor: f.feeMinor,
        feeRow: appliedRow(r, f.feeRowId),
      },
    ];
  });
}

function ownTransfers(r: Refs): ExpectedJson['ownTransfers'] {
  return factsOf(r, 'own_transfer').flatMap((f) => {
    const from = appliedRow(r, f.fromRowId);
    const to = appliedRow(r, f.toRowId);
    if (from === null && to === null) return [];
    if (from === null || to === null) {
      throw new Error(`${r.sc.def.name}: own transfer ${f.id} split across scenarios`);
    }
    return [
      { from, to, amountMinor: f.amountMinor, fee: appliedRow(r, f.feeRowId), sms: smsRef(r, f.smsId) },
    ];
  });
}

function fx(r: Refs): ExpectedJson['fx'] {
  return factsOf(r, 'purchase').flatMap((f) => {
    const sms = smsRef(r, f.smsId);
    const row = appliedRow(r, f.rowId);
    if (f.original === undefined || sms === null || row === null) return [];
    const estimate = convertMinor(f.original.minor, DEFAULT_USD_RATE_PPM, f.original.currency, 'LKR');
    return [{ sms, original: f.original, estimateMinorAt346: estimate, row, postedMinor: f.amountMinor }];
  });
}

function refunds(r: Refs): ExpectedJson['refunds'] {
  return factsOf(r, 'refund').flatMap((f) => {
    const refund = appliedRow(r, f.rowId);
    if (refund === null) return [];
    const original = r.sc.story.facts.find((o) => o.id === f.of);
    const originalRow = original?.kind === 'purchase' ? rowRef(r, original.rowId) : null;
    if (originalRow === null) {
      throw new Error(`${r.sc.def.name}: refund ${f.id} without its original in the same statement set`);
    }
    return [{ original: originalRow, refund, amountMinor: f.amountMinor }];
  });
}

function neverPosted(r: Refs): ExpectedJson['neverPosted'] {
  return neverPostedFacts(r).flatMap((f) => {
    const sms = smsRef(r, f.smsId);
    return sms === null ? [] : [{ sms, merchant: f.merchant, amountMinor: f.amountMinor, date: f.date }];
  });
}

function pendingAtEnd(r: Refs): ExpectedJson['pendingAtEnd'] {
  return factsOf(r, 'purchase').flatMap((f) => {
    const sms = smsRef(r, f.smsId);
    if (!smsHere(r, f.smsId) || sms === null || f.rowId === undefined || rowRef(r, f.rowId) !== null) {
      return [];
    }
    const later = r.primaries.find((p) => p.rowRefs.has(f.rowId ?? ''));
    return [
      {
        sms,
        merchant: f.merchant,
        amountMinor: f.amountMinor,
        postsIn: later?.def.name ?? 'outside every scenario',
      },
    ];
  });
}

function cancelled(r: Refs): ExpectedJson['cancelled'] {
  return factsOf(r, 'purchase').flatMap((f) => {
    const auth = smsRef(r, f.smsId);
    const cancel = smsRef(r, f.cancelSmsId);
    return smsHere(r, f.cancelSmsId) && auth !== null && cancel !== null
      ? [{ auth, cancel, merchant: f.merchant, amountMinor: f.amountMinor }]
      : [];
  });
}

function declined(r: Refs): ExpectedJson['declinedThenRetried'] {
  return factsOf(r, 'decline').flatMap((f) => {
    const retry = r.sc.story.facts.find((o) => o.id === f.retryPurchase);
    const decline = smsRef(r, f.declineSmsId);
    const retrySms = retry?.kind === 'purchase' ? smsRef(r, retry.smsId) : null;
    if (!smsHere(r, f.declineSmsId) || decline === null || retrySms === null || retry?.kind !== 'purchase') {
      return [];
    }
    return [
      {
        decline,
        retry: retrySms,
        retryRow: appliedRow(r, retry.rowId),
        merchant: f.merchant,
        amountMinor: f.amountMinor,
      },
    ];
  });
}

function heldImports(r: Refs, all: readonly SlicedScenario[]): ExpectedJson['heldImports'] {
  return r.sc.def.held.map((h) => {
    const st = r.sc.statements.find((s) => s.slice.file === h.file);
    if (!st) throw new Error(`${r.sc.def.name}: held file ${h.file} missing`);
    if (h.reason === 'self_check_failed') {
      const c = st.slice.corrupt;
      const row = c === undefined ? undefined : st.rows[c.seq];
      if (c === undefined || row === undefined) throw new Error('self_check_failed needs a corrupt row');
      const expected = st.balances[c.seq] ?? 0;
      return {
        file: h.file,
        after: h.after,
        reason: h.reason,
        differenceMinor: c.deltaMinor,
        row: {
          seq: c.seq,
          txnDate: row.txnDate,
          description: row.description,
          expectedMinor: expected,
          printedMinor: expected + c.deltaMinor,
        },
      };
    }
    const previous = h.after.flatMap((step) => ('statement' in step ? [step.statement] : []));
    const lastFile = previous.at(-1) ?? '';
    const [dir = '', file = ''] = lastFile.replace('../', '').split('/');
    const verified = all.find((o) => o.def.name === dir)?.statements.find((s) => s.slice.file === file);
    if (!verified) throw new Error(`${r.sc.def.name}: cannot find ${lastFile}`);
    return {
      file: h.file,
      after: h.after,
      reason: h.reason,
      statementOpeningMinor: st.opening,
      ledgerVerifiedMinor: verified.closing,
      ledgerVerifiedAsOf: verified.parsed.periodEnd,
      differenceMinor: st.opening - verified.closing,
    };
  });
}

export function buildExpected(sc: SlicedScenario, all: readonly SlicedScenario[]): ExpectedJson {
  const r = buildRefs(sc, all);
  const missedSms = factsOf(r, 'purchase').flatMap((f) => {
    const row = appliedRow(r, f.rowId);
    return f.smsId === undefined && row !== null ? [row] : [];
  });
  const gapOnly = sc.def.sms === null && sc.def.held.some((h) => h.reason === 'opening_mismatch');
  const raisedQuestions = gapOnly ? null : questions(r);
  return {
    schemaVersion: 1,
    scenario: sc.def.name,
    description: sc.def.description,
    generatedBy: 'scripts/gen-scenarios.ts',
    timeZone: TIME_ZONE,
    currency: 'LKR',
    accounts: ACCOUNTS,
    people: PEOPLE,
    continuesFrom: sc.def.continuesFrom,
    replay: sc.def.replay,
    statements: statements(r),
    sms: smsSummary(r),
    smsMatches: smsMatches(r),
    missedSms,
    fees: fees(r),
    atmWithdrawals: atmWithdrawals(r),
    ownTransfers: ownTransfers(r),
    fx: fx(r),
    refunds: refunds(r),
    neverPosted: neverPosted(r),
    pendingAtEnd: pendingAtEnd(r),
    cancelled: cancelled(r),
    declinedThenRetried: declined(r),
    heldImports: heldImports(r, all),
    questions: raisedQuestions,
    questionsWithEarlierAnswers: sc.def.continuesFrom.length === 0 ? null : questionsWithEarlierAnswers(r),
    questionGroups:
      sc.def.groups === true && raisedQuestions !== null ? questionGroups(sc, raisedQuestions) : null,
    peopleBalances: peopleBalances(r),
  };
}
