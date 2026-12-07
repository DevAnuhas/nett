/**
 * What Explain reads about (docs/ai.md §4.2, §5.1): which questions it takes, the payment's merchant
 * identity, the bounded window of candidates, and the facts sent as context. Read through RLS in the
 * caller's read-only transaction; nothing here writes.
 */
import { addDays } from '@nett/core/ledger/dates.ts';
import { normalizeMerchant } from '@nett/core/parsers/index.ts';
import type { TxnKind, TxnSource } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import { isOpenLine } from '../engine/lines.ts';
import { moneySide } from '../engine/reclassify.ts';
import type { TxnSnapshot } from '../engine/reclassify.ts';
import { toMinor } from '../engine/rows.ts';
import { NettError } from '../errors.ts';
import type { ExplainSettings } from './config.ts';
import type { NamedId, PaymentFacts } from './payload.ts';

/** A payment as the request and the preview see it: what the bank wrote, and its description. */
export type WindowPayment = PaymentFacts & { description: string };

/** The kinds of question Explain reads: about one payment (docs/ai.md §5.1). */
export const EXPLAINABLE_KINDS = ['categorize', 'transfer_or_spend'] as const;
export type ExplainableKind = (typeof EXPLAINABLE_KINDS)[number];

export function isExplainable(kind: string): kind is ExplainableKind {
  return EXPLAINABLE_KINDS.some((k) => k === kind);
}

export function questionGone(): NettError {
  return new NettError('not_found', 'This question is no longer open.');
}

interface CandidateRow {
  id: string;
  date: string;
  merchant: string | null;
  description: string;
  kind: TxnKind;
  source: TxnSource;
  amount: unknown;
}

/** Transfer descriptions can be opaque bank references. Their amount and date are enough to propose a link. */
export function descriptorForModel(payment: {
  merchant: string | null;
  description: string;
  kind: TxnKind;
  source: TxnSource;
}): string {
  if (payment.source === 'sms' || payment.source === 'statement') {
    if (payment.kind === 'transfer') return 'Bank transfer';
    if (payment.merchant === null) return 'Bank payment';
  }
  return payment.merchant ?? payment.description;
}

/**
 * The window (§4.2): incoming payments in the same currency. Exclude balance anchors, other
 * non-payment adjustments, own-account transfers and already linked payments before the limit.
 */
export async function windowCandidates(
  ctx: Ctx,
  payment: { id: string; date: string; currency: string },
  settings: Pick<ExplainSettings, 'windowDays' | 'windowMax'>,
): Promise<WindowPayment[]> {
  const from = addDays(payment.date, -settings.windowDays);
  const to = addDays(payment.date, settings.windowDays);
  const rows = await ctx.tx<CandidateRow[]>`
    select t.id, t.purchase_date::text as date, t.kind, t.source, t.merchant,
           t.description, sum(l.amount_minor)::bigint as amount
    from nett.transactions t
    join nett.ledger_lines l on l.transaction_id = t.id
    join nett.accounts a on a.id = l.account_id
    where t.id <> ${payment.id} and t.state <> 'void'
      and t.kind in ('transfer', 'income', 'settlement')
      and a.kind in ('bank', 'credit_card', 'cash', 'wallet') and l.currency = ${payment.currency}
      and t.purchase_date between ${from}::date and ${to}::date
      and not exists (select 1 from nett.ledger_lines outgoing
                      join nett.accounts own on own.id = outgoing.account_id
                      where outgoing.transaction_id = t.id
                        and own.kind in ('bank', 'credit_card', 'cash', 'wallet', 'investment')
                        and (outgoing.amount_minor < 0 or outgoing.currency <> ${payment.currency}))
      and not exists (select 1 from nett.transaction_links k
                      where k.from_transaction_id = t.id or k.to_transaction_id = t.id)
    group by t.id
    having sum(l.amount_minor) > 0
    order by abs(t.purchase_date - ${payment.date}::date), t.purchase_date, t.id
    limit ${settings.windowMax}`;
  return rows.map((r) => ({
    transactionId: r.id,
    descriptor: descriptorForModel(r),
    description: r.description,
    amountMinor: toMinor(r.amount),
    date: r.date,
  }));
}

/** Facts about this merchant or about people the words name: the structured fact only, newest first. */
export async function relevantFacts(
  ctx: Ctx,
  merchantKey: string | null,
  namedPeople: readonly string[],
  max: number,
): Promise<string[]> {
  const rows = await ctx.tx<{ fact: string }[]>`
    select f.fact from nett.memory_facts f
    where f.merchant_key = ${merchantKey}
       or exists (select 1 from nett.memory_fact_people p
                  where p.fact_id = f.id and p.person_id = any(${[...namedPeople]}::uuid[]))
    order by f.created_at desc, f.id desc
    limit ${max}`;
  return rows.map((r) => r.fact);
}

/** The people whose name appears in the words (case-insensitive): their facts are context. */
export function namedIn(words: string, people: readonly NamedId[]): string[] {
  const lower = words.toLowerCase();
  return people
    .filter((p) => p.name.trim().length > 1 && lower.includes(p.name.trim().toLowerCase()))
    .map((p) => p.id);
}

/** The merchant identity a remembered split matches on (docs/ai.md §7), or null for none. */
export function merchantIdentity(merchant: string | null): { key: string; label: string } | null {
  if (merchant === null) return null;
  const key = normalizeMerchant(merchant).slice(0, 200);
  const label = merchant.trim().replaceAll(/\s+/gu, ' ').slice(0, 200);
  return key.length === 0 || label.length === 0 ? null : { key, label };
}

/** What each kind of refusal says (docs/ai.md §5.1, D-122). */
const NOT_EXPLAINABLE: Readonly<Record<'question' | 'money_in' | 'part_filed', string>> = {
  question: 'Nett can work out only a question about one payment from your words. Choose an answer instead.',
  money_in: 'Nett can work out a payment you made from your words. For money in, choose an answer instead.',
  part_filed:
    'Part of this payment is already filed, so Nett can’t work out the rest from your words. Choose an answer instead.',
};

/** A question Explain does not take: only one about a payment the person made, none of it filed yet. */
export function notExplainable(what: keyof typeof NOT_EXPLAINABLE): NettError {
  return new NettError('invalid_input', NOT_EXPLAINABLE[what]);
}

export function questionNotFound(): NettError {
  return new NettError('not_found', 'question not found');
}

/**
 * Whether the whole payment still waits to be filed: its open lines (Uncategorised, Unidentified)
 * carry all of the money side. A payment filed in part (some lines filed, some open) is not one a
 * proposal can file exactly, so Explain refuses it and no remembered split pre-fills it (D-122).
 */
export function wholeIsOpen(txn: TxnSnapshot): boolean {
  let open = 0;
  for (const line of txn.lines) if (isOpenLine(line)) open += line.amount;
  return open === -moneySide(txn).amount;
}

/** The owner's display name (never sent: its words are scrubbed from descriptors), or null. */
export async function ownerName(ctx: Ctx): Promise<string | null> {
  const [row] = await ctx.tx<{ display_name: string | null }[]>`
    select display_name from nett.profiles where owner_id = ${ctx.userId}`;
  return row?.display_name ?? null;
}
