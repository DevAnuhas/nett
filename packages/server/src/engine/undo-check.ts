/**
 * Undo of an entry just made (D-070), the pure half: the entry's version and whether Undo may void
 * it. entry-undo.ts loads the state and does the writing. Runtime-agnostic (Web Crypto only).
 */
import type { TxnKind, TxnState } from '@nett/core/types.ts';
import type { UndoFlow, UndoRefusal } from '../contracts.ts';

/** The void reason each flow stores (the iPhone app's words, so both clients write the same history). */
export const UNDO_REASONS: Readonly<Record<UndoFlow, string>> = {
  add: 'added by mistake',
  cash_count: 'Cash count undone',
  settle: 'Settlement undone',
};

export function isUndoFlow(value: string): value is UndoFlow {
  return Object.hasOwn(UNDO_REASONS, value);
}

const UNDO_FLOWS: readonly UndoFlow[] = ['add', 'cash_count', 'settle'];

export interface EntryLine {
  id: string;
  accountId: string;
  /** Exact, as Postgres prints the bigint. */
  amountMinor: string;
  currency: string;
  clearState: string | null;
  statementRowId: string | null;
}

/** Everything about an entry that Undo compares or checks. */
export interface EntryState {
  kind: TxnKind;
  state: TxnState;
  voidReason: string | null;
  /** Microseconds since the epoch: moves with every edit of the transaction row. */
  updatedAt: string;
  lines: EntryLine[];
  /**
   * `settled`: an SMS a bank feed hold settled into this entry because of the entry itself (D-128).
   * Voiding gives it back to held, so it never refuses Undo. Not part of the version.
   */
  evidence: { id: string; role: string; settled?: boolean }[];
  /** Bank feed events linked to the entry (`<source id>:<event key>`): the bank's own record of it. */
  feedLinks: string[];
  /** Links from or to the entry (refund_of, fee_of, settles, duplicate_of). */
  linkIds: string[];
  questions: { id: string; status: string }[];
  /** The cash count whose gap this entry is; null for any other entry. */
  countId: string | null;
  /**
   * How many cash counts each cash place the entry moves money on has. Counts are never deleted, so
   * a new one (whose gap assumed this entry) is the only way the number moves.
   */
  cashCounts: { accountId: string; counts: number }[];
}

/**
 * Two hashes: `entry` covers the entry itself, `cash` the counts of its cash places, so a count
 * made after it (whose gap assumed the entry) refuses Undo with its own reason.
 */
export interface EntryVersion {
  entry: string;
  cash: string;
}

const HASH_HEX = /^[0-9a-f]{64}$/u;

/** Code-unit order, the same in every runtime and locale (ids and uuids, not words). */
function compareText(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

function byId<T extends { id: string }>(items: readonly T[]): T[] {
  return items.toSorted((a, b) => compareText(a.id, b.id));
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * The parts' canonical text: fixed key order, every list sorted, so equal states hash equal. The
 * flow comes first: a version is issued for the flow that made the entry, so the same ticket under
 * another flow (another void reason) matches nothing.
 */
export function versionTexts(s: EntryState, flow: UndoFlow): { entry: string; cash: string } {
  // Feed links join the text only when there are any, so every version issued before them still
  // matches an entry the feed never touched.
  const feed = s.feedLinks.length === 0 ? {} : { feed: s.feedLinks.toSorted(compareText) };
  const entry = JSON.stringify({
    flow,
    state: s.state,
    voidReason: s.voidReason,
    updatedAt: s.updatedAt,
    lines: byId(s.lines).map((l) => [
      l.id,
      l.accountId,
      l.amountMinor,
      l.currency,
      l.clearState,
      l.statementRowId,
    ]),
    evidence: byId(s.evidence).map((e) => [e.id, e.role]),
    links: s.linkIds.toSorted(compareText),
    questions: byId(s.questions).map((q) => [q.id, q.status]),
    countId: s.countId,
    ...feed,
  });
  const cash = JSON.stringify(
    s.cashCounts
      .toSorted((a, b) => compareText(a.accountId, b.accountId))
      .map((c) => [c.accountId, c.counts]),
  );
  return { entry, cash };
}

export async function entryVersionOf(s: EntryState, flow: UndoFlow): Promise<EntryVersion> {
  const texts = versionTexts(s, flow);
  return { entry: await sha256(texts.entry), cash: await sha256(texts.cash) };
}

/**
 * Why the flow cannot be this entry's, or null when it can: a cash count's gap is undone only as a
 * cash count, and Settle up only undoes a settlement. (Add can make a settlement too, when a person
 * owes all of it, so which of the two made one is told by the version, see `issuedFor`.)
 */
export function flowMismatch(s: EntryState, flow: UndoFlow): string | null {
  if (flow === 'cash_count') return s.countId === null ? 'this is not a cash count' : null;
  if (s.countId !== null) return 'this is a cash count, not an entry';
  if (flow === 'settle' && s.kind !== 'settlement') return 'this is not a settlement';
  return null;
}

/** The flow a still-current version was issued for; null when it matches no flow (changed, or not one). */
export async function issuedFor(s: EntryState, given: EntryVersion | null): Promise<UndoFlow | null> {
  if (given === null) return null;
  const versions = await Promise.all(
    UNDO_FLOWS.map(async (flow) => ({ flow, v: await entryVersionOf(s, flow) })),
  );
  return versions.find(({ v }) => v.entry === given.entry && v.cash === given.cash)?.flow ?? null;
}

/** The opaque string a client keeps: '<entry hash>.<cash hash>'. */
export function formatVersion(v: EntryVersion): string {
  return `${v.entry}.${v.cash}`;
}

/** A version string back into its parts; null when it is not one (it then matches nothing). */
export function parseVersion(text: string): EntryVersion | null {
  const [entry, cash, ...rest] = text.split('.');
  if (entry === undefined || cash === undefined || rest.length > 0) return null;
  return HASH_HEX.test(entry) && HASH_HEX.test(cash) ? { entry, cash } : null;
}

export type UndoDecision =
  | { kind: 'void' }
  | { kind: 'already_undone' }
  | { kind: 'refuse'; refusal: UndoRefusal };

function refuse(refusal: UndoRefusal): UndoDecision {
  return { kind: 'refuse', refusal };
}

/**
 * Whether Undo may void the entry now. The specific reasons come first, so the person hears the
 * likeliest cause; any other difference from the version they were given is `changed`.
 */
export function undoDecision(
  s: EntryState,
  versions: { current: EntryVersion; given: EntryVersion | null },
  reason: string,
): UndoDecision {
  if (s.state === 'void') {
    return s.voidReason === reason ? { kind: 'already_undone' } : refuse('already_void');
  }
  const confirmed = s.lines.some(
    (l) => l.statementRowId !== null || l.clearState === 'cleared' || l.clearState === 'opening',
  );
  if (confirmed) return refuse('statement');
  const bankEvidence = s.evidence.some(
    (e) => (e.role === 'sms' && e.settled !== true) || e.role === 'statement_row',
  );
  if (bankEvidence || s.feedLinks.length > 0) return refuse('bank_message');
  if (s.linkIds.length > 0) return refuse('linked');
  const { current, given } = versions;
  if (given === null || given.entry !== current.entry) return refuse('changed');
  if (given.cash !== current.cash) return refuse('counted_since');
  return { kind: 'void' };
}

/** What a refusal says (people read it: the web's toast, the app's message). */
export const UNDO_REFUSALS: Readonly<Record<UndoRefusal, string>> = {
  already_void: 'It was already voided.',
  statement: 'The bank statement confirms it, so it stays.',
  bank_message: 'A bank message was matched to it, so it stays.',
  linked: 'Another payment is linked to it now, so it stays.',
  counted_since: 'The cash was counted again after it, so it stays.',
  changed: 'It changed after it was saved, so it stays.',
};
