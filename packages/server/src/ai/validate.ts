/**
 * What code checks before anything is shown (docs/ai.md §5.3): the model's answer, already decoded
 * to the schema (explain-schema.ts), read against exactly what the request sent. A failure becomes a
 * follow-up (§5.4: new_person, amounts, owes_or_gift, unclear), or `invalid_input` in words when
 * nothing sensible can be asked (a ref the request never sent, a name Nett can't keep, cash that
 * can't move in this currency). The drafts come from code (drafts.ts). Pure.
 *
 * Checked, in this order:
 * - every ref is one the request sent (refs.ts maps); links only from the window;
 * - every person exists, or becomes a new_person follow-up until one has asked about them;
 * - every amount reads in the payment's currency, and the owner's share plus every share equals the
 *   payment exactly, in minor units;
 * - each person appears once; a settled share names exactly one settlement, a window payment of the
 *   same amount or cash of the same amount, and no window payment settles two shares;
 * - what goes to a category has one of the person's spending categories;
 * - text is cut to its cap and kept as plain text.
 * Only then does the model's own follow-up question count: a reading with one is shown, not confirmed.
 */
import { isIsoDate } from '@nett/core/ledger/dates.ts';
import type { Currency, Minor } from '@nett/core/types.ts';
import type {
  ExplanationOutput,
  NewPersonDraft,
  ProposalDraft,
  ProposalPerson,
  RememberOffer,
} from '../contracts.ts';
import { NettError } from '../errors.ts';
import { fromModelAmount } from './amounts.ts';
import { buildDrafts, buildRememberOffer, categoryMinor, personKey } from './drafts.ts';
import type { Reading, ReadShare, Settlement } from './drafts.ts';
import { SPLIT_METHODS } from './explain-schema.ts';
import type { SplitMethod } from './explain-schema.ts';
import { followUps, MAX_FOLLOW_UP } from './follow-ups.ts';
import type { FollowUpRecord } from './follow-ups.ts';
import type { RequestRefs } from './payload.ts';
import { oneLine, plainText } from './text.ts';

/** A person's name as Nett keeps it (accounts.name is 1-80 characters). */
export const MAX_PERSON_NAME = 80;
/** A remembered fact's words (memory_facts.fact). */
export const MAX_FACT = 280;

/** A window payment as loaded: money in, so a positive amount. */
export interface CandidateFacts {
  transactionId: string;
  date: string;
  description: string;
  amountMinor: Minor;
}

export interface ValidationContext {
  currency: Currency;
  /** The payment the question is about: money out, so a negative amount. */
  payment: { transactionId: string; date: string; description: string; amountMinor: Minor };
  candidates: ReadonlyMap<string, CandidateFacts>;
  refs: RequestRefs;
  /** The person's people (not archived) and spending categories, by id. */
  people: ReadonlyMap<string, string>;
  categories: ReadonlyMap<string, string>;
  /** The cash wallet, with its currency. */
  cash: { accountId: string; name: string; currency: string } | null;
  /** Today and the first day Nett counts, in the owner's zone (a cash date must fall between). */
  today: string;
  trackFrom: string | null;
  /** New names a new_person follow-up already asked about (lower case): now accepted as new. */
  askedNames: readonly string[];
  /** The payment's merchant identity (normalised key and label), if it has a merchant. */
  merchant: { key: string; label: string } | null;
}

/** What the person sees: the drafts so far, a follow-up blocking Confirm, and the offer to remember. */
export interface Interpretation {
  understood: boolean;
  drafts: ProposalDraft[];
  followUp: FollowUpRecord | null;
  remember: RememberOffer | null;
}

/** Stop and ask: thrown while reading, caught once in validateExplanation (never escapes it). */
class NeedsFollowUpError extends Error {
  readonly followUp: FollowUpRecord;
  constructor(followUp: FollowUpRecord) {
    super(followUp.question);
    this.name = 'NeedsFollowUpError';
    this.followUp = followUp;
  }
}

function askFirst(followUp: FollowUpRecord): never {
  throw new NeedsFollowUpError(followUp);
}

function couldNotRead(): never {
  throw new NettError(
    'invalid_input',
    "Nett couldn't make sense of the answer it got for these words. Explain it again in other words, or choose an answer.",
  );
}

/** Looks like a ref ('t3', 'p12', 'c2'): one the request did not send is refused, never guessed. */
const REF_SHAPE = /^[a-z]\d{1,4}$/u;

function refId(sent: ReadonlyMap<string, string>, ref: string): string {
  const id = sent.get(ref.trim());
  return id ?? couldNotRead();
}

type Resolved = { kind: 'existing'; personId: string; name: string } | { kind: 'new'; name: string };

function resolvePerson(raw: string, ctx: ValidationContext): Resolved {
  const text = raw.trim();
  if (REF_SHAPE.test(text)) {
    const personId = refId(ctx.refs.people, text);
    const name = ctx.people.get(personId);
    return name === undefined ? couldNotRead() : { kind: 'existing', personId, name };
  }
  const name = oneLine(text);
  if (name.length === 0 || name.length > MAX_PERSON_NAME) couldNotRead();
  const lower = name.toLowerCase();
  const same = [...ctx.people].filter(([, n]) => n.trim().toLowerCase() === lower);
  const [only] = same;
  if (only !== undefined && same.length === 1) return { kind: 'existing', personId: only[0], name: only[1] };
  return { kind: 'new', name };
}

function identity(person: Resolved): string {
  return person.kind === 'existing' ? `id:${person.personId}` : `new:${person.name.toLowerCase()}`;
}

interface People {
  /** The person in the proposal: new people get keys in order of first appearance ('new:1', …). */
  proposal: (person: Resolved) => ProposalPerson;
  /** The person, only if already in the proposal (a share or cash); null for a new name that isn't. */
  known: (person: Resolved) => ProposalPerson | null;
  drafts: () => NewPersonDraft[];
}

function asPerson(draft: NewPersonDraft): ProposalPerson {
  return { kind: 'new', key: draft.key, name: draft.name };
}

function newPeople(): People {
  const keys = new Map<string, NewPersonDraft>();
  return {
    proposal: (person) => {
      if (person.kind === 'existing') return person;
      const id = identity(person);
      const draft = keys.get(id) ?? { kind: 'new_person', key: `new:${keys.size + 1}`, name: person.name };
      keys.set(id, draft);
      return asPerson(draft);
    },
    known: (person) => {
      if (person.kind === 'existing') return person;
      const draft = keys.get(identity(person));
      return draft === undefined ? null : asPerson(draft);
    },
    drafts: () => [...keys.values()],
  };
}

interface ParsedShare {
  person: Resolved;
  amountMinor: Minor;
  relation: ReadShare['relation'];
  settledBy: string | null;
  inCash: boolean;
}

interface ParsedCash {
  person: Resolved;
  amountMinor: Minor;
  date: string | null;
}

/** Refs first (a ref never sent refuses the whole answer), then names, then amounts. */
function parse(output: ExplanationOutput, ctx: ValidationContext) {
  const categoryId = output.category === null ? null : refId(ctx.refs.categories, output.category);
  for (const link of output.link_transaction_ids) refId(ctx.refs.candidates, link);
  const shares = output.shares.map((s) => ({
    raw: s,
    person: resolvePerson(s.person, ctx),
    settledBy:
      s.settled_by_transaction_id === null ? null : refId(ctx.refs.candidates, s.settled_by_transaction_id),
  }));
  const cash = output.new_cash_entries.map((c) => ({ raw: c, person: resolvePerson(c.person, ctx) }));
  const rememberPeople = output.remember?.people.map((p) => resolvePerson(p, ctx)) ?? [];
  const unasked = [...shares, ...cash]
    .map((s) => s.person)
    .find((p) => p.kind === 'new' && !ctx.askedNames.includes(p.name.toLowerCase()));
  // A new name is asked about before an amount Nett can't read.
  const read = (text: string): Minor =>
    fromModelAmount(text, ctx.currency) ??
    askFirst(
      unasked === undefined ? followUps.unreadableAmount(ctx.currency) : followUps.newPerson(unasked.name),
    );
  const myMinor = read(output.my_share);
  const parsedShares: ParsedShare[] = shares.map((s) => ({
    person: s.person,
    amountMinor: read(s.raw.amount),
    relation: s.raw.relation,
    settledBy: s.settledBy,
    inCash: s.raw.settled_in_cash,
  }));
  const parsedCash: ParsedCash[] = cash.map((c) => ({
    person: c.person,
    amountMinor: read(c.raw.amount),
    date: c.raw.date,
  }));
  return { categoryId, myMinor, shares: parsedShares, cash: parsedCash, rememberPeople, unasked };
}

function cashDate(date: string | null, who: string, ctx: ValidationContext): string {
  const day = date?.trim() ?? ctx.payment.date;
  const fits = isIsoDate(day) && day <= ctx.today && (ctx.trackFrom === null || day >= ctx.trackFrom);
  return fits ? day : askFirst(followUps.cashDate(who));
}

function settle(
  share: ParsedShare,
  ctx: ValidationContext,
  used: { transfers: Set<string>; cash: Set<ParsedCash>; entries: readonly ParsedCash[] },
): Settlement | null {
  const who = share.person.name;
  const settled = share.settledBy !== null || share.inCash;
  if (share.relation !== 'already_paid') return settled ? askFirst(followUps.howPaidBack(who)) : null;
  if (share.settledBy !== null && share.inCash) askFirst(followUps.howPaidBack(who));
  if (share.settledBy !== null) {
    const candidate = ctx.candidates.get(share.settledBy) ?? couldNotRead();
    if (used.transfers.has(candidate.transactionId)) {
      askFirst(followUps.transferTwice({ minor: candidate.amountMinor, date: candidate.date }, ctx.currency));
    }
    if (candidate.amountMinor !== share.amountMinor) {
      askFirst(
        followUps.transferMismatch(
          who,
          { minor: candidate.amountMinor, date: candidate.date },
          share.amountMinor,
          ctx.currency,
        ),
      );
    }
    used.transfers.add(candidate.transactionId);
    return {
      kind: 'transfer',
      transactionId: candidate.transactionId,
      date: candidate.date,
      description: candidate.description,
    };
  }
  if (!share.inCash) return askFirst(followUps.howPaidBack(who));
  if (ctx.cash === null || ctx.cash.currency !== ctx.currency) {
    throw new NettError(
      'invalid_input',
      `Your cash wallet isn't in ${ctx.currency}, so cash can't pay back a share of this payment.`,
    );
  }
  const entry = used.entries.find((c) => !used.cash.has(c) && identity(c.person) === identity(share.person));
  if (entry === undefined) return { kind: 'cash', date: cashDate(null, who, ctx) };
  if (entry.amountMinor !== share.amountMinor) {
    askFirst(followUps.cashMismatch(who, entry.amountMinor, share.amountMinor, ctx.currency));
  }
  used.cash.add(entry);
  return { kind: 'cash', date: cashDate(entry.date, who, ctx) };
}

function reading(parsed: ReturnType<typeof parse>, ctx: ValidationContext, people: People): Reading {
  const total = -ctx.payment.amountMinor;
  const seen = new Set<string>();
  for (const s of parsed.shares) {
    if (seen.has(identity(s.person))) askFirst(followUps.personTwice(s.person.name));
    seen.add(identity(s.person));
  }
  const sum = parsed.shares.reduce((a, s) => a + s.amountMinor, parsed.myMinor);
  if (sum !== total) askFirst(followUps.amountsDontAddUp(sum, total, ctx.currency));
  const used = { transfers: new Set<string>(), cash: new Set<ParsedCash>(), entries: parsed.cash };
  const shares: ReadShare[] = parsed.shares.map((s) => ({
    person: people.proposal(s.person),
    amountMinor: s.amountMinor,
    relation: s.relation,
    settlement: settle(s, ctx, used),
  }));
  const stray = parsed.cash.find((c) => !used.cash.has(c));
  if (stray !== undefined) {
    askFirst(followUps.cashWithoutShare(stray.person.name, stray.amountMinor, ctx.currency));
  }
  const categoryName = parsed.categoryId === null ? undefined : ctx.categories.get(parsed.categoryId);
  const category =
    parsed.categoryId === null || categoryName === undefined
      ? null
      : { id: parsed.categoryId, name: categoryName };
  if (categoryMinor({ myMinor: parsed.myMinor, shares }) > 0 && category === null) {
    askFirst(followUps.whichCategory());
  }
  return {
    currency: ctx.currency,
    payment: {
      transactionId: ctx.payment.transactionId,
      date: ctx.payment.date,
      description: ctx.payment.description,
      totalMinor: total,
    },
    category,
    myMinor: parsed.myMinor,
    shares,
    newPeople: people.drafts(),
    cash: ctx.cash === null ? null : { accountId: ctx.cash.accountId, name: ctx.cash.name },
  };
}

function rememberOffer(
  output: ExplanationOutput,
  read: Reading,
  extra: { rememberPeople: readonly Resolved[]; people: People; ctx: ValidationContext },
): RememberOffer | null {
  const offer = output.remember;
  if (offer === null) return null;
  const fact = plainText(offer.fact, MAX_FACT);
  if (fact.length === 0) return null;
  const people = new Map<string, ProposalPerson>();
  for (const p of extra.rememberPeople) {
    const known = extra.people.known(p);
    if (known !== null) people.set(personKey(known), known);
  }
  const method: SplitMethod = SPLIT_METHODS.find((m) => m === offer.split_method) ?? 'none';
  return buildRememberOffer(
    { fact, aboutMerchant: offer.merchant !== null, people: [...people.values()], method },
    read,
    extra.ctx.merchant,
  );
}

function modelFollowUp(output: ExplanationOutput): FollowUpRecord | null {
  const question =
    output.follow_up_question === null ? '' : plainText(output.follow_up_question, MAX_FOLLOW_UP);
  return question.length === 0 ? null : followUps.model(question);
}

/** The model's answer, checked and turned into what the person sees. */
export function validateExplanation(output: ExplanationOutput, ctx: ValidationContext): Interpretation {
  if (ctx.payment.amountMinor >= 0) throw new Error('validateExplanation reads money out only');
  if (!output.understood) {
    return { understood: false, drafts: [], followUp: modelFollowUp(output), remember: null };
  }
  // Refs are checked before anything else: one the request never sent refuses the whole answer.
  const parsed = parseOrAsk(output, ctx);
  if (!parsed.ok) return { understood: true, drafts: [], followUp: parsed.followUp, remember: null };
  const { unasked } = parsed.value;
  try {
    const people = newPeople();
    const read = reading(parsed.value, ctx, people);
    const drafts = buildDrafts(read);
    // A new name is asked about first; the preview shows the rest as far as it is known.
    if (unasked !== undefined) {
      return { understood: true, drafts, followUp: followUps.newPerson(unasked.name), remember: null };
    }
    const asked = modelFollowUp(output);
    if (asked !== null) return { understood: true, drafts, followUp: asked, remember: null };
    return {
      understood: true,
      drafts,
      followUp: null,
      remember: rememberOffer(output, read, { rememberPeople: parsed.value.rememberPeople, people, ctx }),
    };
  } catch (error) {
    if (!(error instanceof NeedsFollowUpError)) throw error;
    const followUp = unasked === undefined ? error.followUp : followUps.newPerson(unasked.name);
    return { understood: true, drafts: [], followUp, remember: null };
  }
}

/** parse(), with an unreadable amount as a follow-up rather than a throw. */
function parseOrAsk(
  output: ExplanationOutput,
  ctx: ValidationContext,
): { ok: true; value: ReturnType<typeof parse> } | { ok: false; followUp: FollowUpRecord } {
  try {
    return { ok: true, value: parse(output, ctx) };
  } catch (error) {
    if (error instanceof NeedsFollowUpError) return { ok: false, followUp: error.followUp };
    throw error;
  }
}
