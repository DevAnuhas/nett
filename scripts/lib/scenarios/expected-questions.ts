/**
 * Expected questions and people balances. Reading of ARCHITECTURE.md §5-6 on a ledger with no
 * rules: every purchase without a rule asks `categorize`; every unclear money in/out asks
 * `transfer_or_spend`; never-posted estimates ask `never_posted`; own transfers, refunds, fees,
 * interest, tax, ATM withdrawals and cash deposits are filed by built-ins and ask nothing.
 */
import { allocate, convertMinor, formatMoney } from '../../../packages/core/src/money.ts';
import { parseSms } from '../../../packages/core/src/parsers/index.ts';
import { addDays } from '../../../packages/core/src/parsers/shared/dates.ts';
import type { Minor } from '../../../packages/core/src/types.ts';
import type { Refs } from './index-refs.ts';
import { appliedRow, replayOrder, smsHere, smsRef, triggerScenario } from './index-refs.ts';
import type { ExpectedJson, ExpectedQuestion, Fact, Person, RowRef, SmsRef } from './model.ts';
import { PEOPLE, TIME_ZONE } from './model.ts';

const DEFAULT_USD_RATE_PPM = 346_000_000;

type Purchase = Extract<Fact, { kind: 'purchase' }>;
type Money = Extract<Fact, { kind: 'money_in' | 'money_out' }>;

interface Raised {
  question: ExpectedQuestion;
  fact: Purchase | Money;
  order: number;
}

/** Where this scenario's replay first meets the fact; null when another scenario raised it. */
function trigger(r: Refs, f: Purchase | Money): { sms: SmsRef } | { row: RowRef } | null {
  if (f.smsId !== undefined) {
    const sms = smsRef(r, f.smsId);
    return smsHere(r, f.smsId) && sms !== null ? { sms } : null;
  }
  const row = appliedRow(r, f.rowId);
  return row === null ? null : { row };
}

function purchaseQuestion(r: Refs, f: Purchase): Raised | null {
  const where = trigger(r, f);
  if (where === null) return null;
  const estimate =
    f.original !== undefined && 'sms' in where
      ? convertMinor(f.original.minor, DEFAULT_USD_RATE_PPM, f.original.currency, 'LKR')
      : f.amountMinor;
  const closed = smsHere(r, f.cancelSmsId);
  let why =
    'sms' in where
      ? 'card purchase SMS, merchant never classified'
      : 'statement purchase with no SMS, merchant never classified';
  if (f.original !== undefined && 'sms' in where) why += `; estimate converted at the default 346 LKR/USD`;
  if (f.sharedWith !== undefined) why += '; shared bill (no template yet)';
  if (closed) why = 'card purchase SMS; the cancellation SMS voids it, which closes the question';
  return {
    question: {
      kind: 'categorize',
      subject: { ...where, merchant: f.merchant, date: f.date, amountMinor: -estimate },
      endState: closed ? 'closed' : 'open',
      why,
      answer: f.answer,
    },
    fact: f,
    order: replayOrder(r, f),
  };
}

/** Local date the SMS says the money moved (a 23:58 credit received after midnight keeps its day). */
function smsDate(r: Refs, smsId: string): string {
  const m = r.sc.story.smsById(smsId);
  const { parsed } = parseSms({
    text: m.text,
    sender: m.sender,
    receivedAt: m.receivedAt,
    timeZone: TIME_ZONE,
  });
  return 'occurredAt' in parsed ? parsed.occurredAt.slice(0, 10) : m.receivedAt.slice(0, 10);
}

function moneyQuestion(r: Refs, f: Money): Raised | null {
  const where = trigger(r, f);
  if (where === null) return null;
  const date =
    'sms' in where && f.smsId !== undefined ? smsDate(r, f.smsId) : r.sc.story.rowById(f.rowId).txnDate;
  const signed = f.kind === 'money_in' ? f.amountMinor : -f.amountMinor;
  const why =
    f.kind === 'money_in'
      ? 'money in from an unknown payer (no income profile, nobody owes this amount)'
      : 'money out to a bare payee or reference that is not an own account';
  return {
    question: {
      kind: 'transfer_or_spend',
      subject: { ...where, counterparty: f.counterparty, date, amountMinor: signed },
      endState: 'open',
      why,
      answer: f.answer,
    },
    fact: f,
    order: replayOrder(r, f),
  };
}

/** SMS estimates of this scenario never seen on its statement, dated in [periodStart-1, periodEnd-7]. */
export function neverPostedFacts(r: Refs): Purchase[] {
  return r.sc.story.facts.filter((f): f is Purchase => {
    if (
      f.kind !== 'purchase' ||
      !smsHere(r, f.smsId) ||
      f.rowId !== undefined ||
      f.cancelSmsId !== undefined
    ) {
      return false;
    }
    const st = r.sc.statements.find((s) => s.slice.bank === f.bank && !r.heldFiles.has(s.slice.file));
    return (
      st !== undefined &&
      f.date >= addDays(st.parsed.periodStart, -1) &&
      f.date <= addDays(st.parsed.periodEnd, -7)
    );
  });
}

function raised(r: Refs): Raised[] {
  const out: Raised[] = [];
  for (const f of r.sc.story.facts) {
    if (f.kind === 'purchase') {
      const q = purchaseQuestion(r, f);
      if (q) out.push(q);
    } else if (f.kind === 'money_in' || f.kind === 'money_out') {
      const q = moneyQuestion(r, f);
      if (q) out.push(q);
    }
  }
  for (const f of neverPostedFacts(r)) {
    const sms = smsRef(r, f.smsId);
    if (sms === null) continue;
    const step = r.sc.def.replay.findIndex(
      (s) =>
        'statement' in s &&
        r.sc.statements.some((st) => st.slice.file === s.statement && st.slice.bank === f.bank),
    );
    out.push({
      question: {
        kind: 'never_posted',
        subject: { sms, merchant: f.merchant, date: f.date, amountMinor: -f.amountMinor },
        endState: 'open',
        why: 'SMS estimate not on the statement within the posting window, and never cancelled',
      },
      fact: f,
      order: 1_000_000 + step * 10_000 + 9999,
    });
  }
  return out.toSorted((a, b) => a.order - b.order);
}

export function questions(r: Refs): ExpectedQuestion[] {
  return raised(r).map((q) => q.question);
}

// ------------------------------------------------------------------------------------------
// People
// ------------------------------------------------------------------------------------------

interface PersonEntry {
  person: Person;
  delta: Minor; // + they owe me more
  line: string;
}

function personEntries(f: Fact): PersonEntry[] {
  if (f.kind === 'purchase' && f.sharedWith !== undefined) {
    const shares = allocate(f.amountMinor, [1, ...f.sharedWith.map(() => 1)]);
    return f.sharedWith.map((person, i) => ({
      person,
      delta: shares[i + 1] ?? 0,
      line: `${f.date} ${f.merchant} ${formatMoney({ minor: f.amountMinor, currency: 'LKR' })} split ${shares.length} ways: ${person} owes ${formatMoney({ minor: shares[i + 1] ?? 0, currency: 'LKR' })}`,
    }));
  }
  if ((f.kind === 'money_in' || f.kind === 'money_out') && f.answer.type === 'person') {
    const delta = f.answer.meaning === 'repaid_me' ? -f.amountMinor : f.amountMinor;
    const verb = f.answer.meaning === 'repaid_me' ? 'repaid' : 'borrowed';
    return [
      {
        person: f.answer.person,
        delta,
        line: `${f.counterparty} ${verb} ${formatMoney({ minor: f.amountMinor, currency: 'LKR' })}`,
      },
    ];
  }
  return [];
}

function scenariosApplied(r: Refs): string[] {
  return [...r.sc.def.continuesFrom, r.sc.def.name];
}

export function peopleBalances(r: Refs): ExpectedJson['peopleBalances'] {
  const balances: Record<string, Minor> = Object.fromEntries(PEOPLE.map((p) => [p, 0]));
  if (r.sc.def.sms === null) {
    return {
      afterAnswers: balances,
      explanation: ['Nothing in this scenario touches people (its import is held).'],
    };
  }
  const applied = new Set(scenariosApplied(r));
  const explanation: string[] = [];
  for (const f of r.sc.story.facts) {
    const home = triggerScenario(r, f);
    if (home === null || !applied.has(home)) continue;
    for (const e of personEntries(f)) {
      balances[e.person] = (balances[e.person] ?? 0) + e.delta;
      explanation.push(`[${home}] ${e.line}`);
    }
  }
  return { afterAnswers: balances, explanation };
}

// ------------------------------------------------------------------------------------------
// With earlier answers saved as rules
// ------------------------------------------------------------------------------------------

/**
 * Questions this scenario raises when every question of `continuesFrom` was answered with its
 * `answer` and saved as a rule (merchant rules are global; payee rules are scoped to the bank).
 * A repayment that equals what the person owes at that moment settles without a question.
 */
export function questionsWithEarlierAnswers(r: Refs): ExpectedQuestion[] {
  const earlier = new Set(r.sc.def.continuesFrom);
  const earlierFacts = r.sc.story.facts.filter((f) => earlier.has(triggerScenario(r, f) ?? ''));
  const merchants = new Set(earlierFacts.flatMap((f) => (f.kind === 'purchase' ? [f.merchant] : [])));
  const payees = new Set(
    earlierFacts.flatMap((f) =>
      f.kind === 'money_in' || f.kind === 'money_out' ? [`${f.bank}|${f.counterparty}`] : [],
    ),
  );
  const all = raised(r);
  const autoFiled = (q: Raised): boolean => {
    const f = q.fact;
    if (f.kind === 'purchase') return q.question.kind === 'categorize' && merchants.has(f.merchant);
    return payees.has(`${f.bank}|${f.counterparty}`);
  };
  const owedBefore = (person: Person, order: number): Minor => {
    const earlierOwed = earlierFacts.flatMap((f) => personEntries(f)).filter((e) => e.person === person);
    const current = all
      .filter((q) => q.order < order && autoFiled(q))
      .flatMap((q) => personEntries(q.fact))
      .filter((e) => e.person === person);
    return [...earlierOwed, ...current].reduce((sum, e) => sum + e.delta, 0);
  };
  return all
    .filter((q) => {
      if (autoFiled(q)) return false;
      const f = q.fact;
      const repaysExactly =
        f.kind === 'money_in' &&
        f.answer.type === 'person' &&
        owedBefore(f.answer.person, q.order) === f.amountMinor;
      return !repaysExactly;
    })
    .map((q) => q.question);
}
