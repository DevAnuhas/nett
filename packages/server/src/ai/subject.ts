/**
 * Fingerprints of what a proposal touches (docs/ai.md §5.6, §5.7; D-122):
 *
 * - **The subject** (Confirm's `stale` check): for every payment the drafts change, its
 *   classification (the non-money lines, kind and rule), whether it is void, its links and its
 *   questions with their status; and every place the drafts name (kind and whether archived). Read in
 *   the same transaction the proposal was built from, so a change between the preview and Confirm,
 *   or a question no longer open, refuses with `stale`. A statement clearing a bank line changes
 *   none of it: the money side and the transaction's state are left out.
 * - **After Confirm** (Undo's "touched" check): each changed payment's same state, kept whole so Undo
 *   can say why it refuses (`already_void`, `linked`, `changed`); each created cash entry's D-070
 *   entry version (undo-check.ts), so Undo refuses exactly as undoEntry would.
 *
 * Everything is read through RLS in the caller's transaction. Hashes are SHA-256 over canonical
 * JSON (keys fixed, lists sorted), through Web Crypto, so Node and Deno agree.
 */
import type { TxnKind } from '@nett/core/types.ts';
import type { ProposalDraft } from '../contracts-ai.ts';
import type { Ctx } from '../db.ts';
import { sha256Hex } from '../platform/tokens.ts';

/** A payment's classification as the fingerprints see it. */
export interface ClassificationState {
  id: string;
  void: boolean;
  kind: TxnKind;
  ruleId: string | null;
  /** [place, signed amount, currency] of every non-money line, sorted. */
  lines: [string, string, string][];
  /** Ids of every link from or to it, sorted. */
  links: string[];
  /** [question id, status] of every question about it, sorted. */
  questions: [string, string][];
}

export interface PlaceState {
  id: string;
  kind: string;
  archived: boolean;
}

/** What a set of drafts touches: the payments they change, and the places they name. */
export interface Subject {
  transactionIds: string[];
  placeIds: string[];
}

/** The states of a set of payments and places, read once, from which any subset is fingerprinted. */
export interface SubjectStates {
  transactions: ReadonlyMap<string, ClassificationState>;
  places: ReadonlyMap<string, PlaceState>;
}

function compare(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

function unique(ids: readonly string[]): string[] {
  return [...new Set(ids)].toSorted(compare);
}

/** The payments and places a proposal's drafts touch. */
export function subjectOf(drafts: readonly ProposalDraft[]): Subject {
  const transactions: string[] = [];
  const places: string[] = [];
  const person = (p: { kind: string; personId?: string }): void => {
    if (p.kind === 'existing' && p.personId !== undefined) places.push(p.personId);
  };
  for (const d of drafts) {
    if (d.kind === 'payment') {
      transactions.push(d.transactionId);
      if (d.myShare !== null) places.push(d.myShare.categoryId);
      for (const s of d.shares) person(s.person);
    } else if (d.kind === 'repayment') {
      transactions.push(d.transactionId);
      person(d.person);
    } else if (d.kind === 'cash') {
      places.push(d.accountId);
      person(d.person);
    }
  }
  return { transactionIds: unique(transactions), placeIds: unique(places) };
}

interface TxnRow {
  id: string;
  is_void: boolean;
  kind: TxnKind;
  rule_id: string | null;
}

/** The classification states of these payments (those the person has; RLS hides the rest). */
export async function classificationStates(
  ctx: Ctx,
  ids: readonly string[],
): Promise<Map<string, ClassificationState>> {
  const wanted = unique(ids);
  if (wanted.length === 0) return new Map();
  const txns = await ctx.tx<TxnRow[]>`
    select id, state = 'void' as is_void, kind, rule_id from nett.transactions where id = any(${wanted}::uuid[])`;
  const lines = await ctx.tx<
    { transaction_id: string; account_id: string; amount: string; currency: string }[]
  >`
    select l.transaction_id, l.account_id, l.amount_minor::text as amount, trim(l.currency) as currency
    from nett.ledger_lines l join nett.accounts a on a.id = l.account_id
    where l.transaction_id = any(${wanted}::uuid[])
      and a.kind not in ('bank', 'credit_card', 'cash', 'wallet', 'investment')
      and a.system_role is distinct from 'unassigned_payment'`;
  const links = await ctx.tx<{ id: string; from_id: string; to_id: string }[]>`
    select id, from_transaction_id as from_id, to_transaction_id as to_id from nett.transaction_links
    where from_transaction_id = any(${wanted}::uuid[]) or to_transaction_id = any(${wanted}::uuid[])`;
  const questions = await ctx.tx<{ id: string; transaction_id: string; status: string }[]>`
    select id, transaction_id, status::text as status from nett.questions
    where transaction_id = any(${wanted}::uuid[])`;
  return new Map(
    txns.map((t) => [
      t.id,
      {
        id: t.id,
        void: t.is_void,
        kind: t.kind,
        ruleId: t.rule_id,
        lines: lines
          .filter((l) => l.transaction_id === t.id)
          .map((l): [string, string, string] => [l.account_id, l.amount, l.currency])
          .toSorted((a, b) => compare(a.join(':'), b.join(':'))),
        links: links
          .filter((l) => l.from_id === t.id || l.to_id === t.id)
          .map((l) => l.id)
          .toSorted(compare),
        questions: questions
          .filter((q) => q.transaction_id === t.id)
          .map((q): [string, string] => [q.id, q.status])
          .toSorted((a, b) => compare(a[0], b[0])),
      },
    ]),
  );
}

async function placeStates(ctx: Ctx, ids: readonly string[]): Promise<Map<string, PlaceState>> {
  const wanted = unique(ids);
  if (wanted.length === 0) return new Map();
  const rows = await ctx.tx<{ id: string; kind: string; archived: boolean }[]>`
    select id, kind::text as kind, archived_at is not null as archived
    from nett.accounts where id = any(${wanted}::uuid[])`;
  return new Map(rows.map((r) => [r.id, { id: r.id, kind: r.kind, archived: r.archived }]));
}

/** The states of every payment and place a proposal might touch, read now. */
export async function loadSubjectStates(ctx: Ctx, subject: Subject): Promise<SubjectStates> {
  const [transactions, places] = await Promise.all([
    classificationStates(ctx, subject.transactionIds),
    placeStates(ctx, subject.placeIds),
  ]);
  return { transactions, places };
}

/** The canonical text of one payment's state (shared by the subject and Undo). */
export function stateText(state: ClassificationState | undefined): string {
  if (state === undefined) return 'missing';
  return JSON.stringify([state.void, state.kind, state.ruleId, state.lines, state.links, state.questions]);
}

/** The subject's fingerprint from states read earlier: a payment or place that is gone counts too. */
export async function fingerprintOf(states: SubjectStates, subject: Subject): Promise<string> {
  const text = JSON.stringify({
    transactions: unique(subject.transactionIds).map((id) => [id, stateText(states.transactions.get(id))]),
    places: unique(subject.placeIds).map((id) => {
      const place = states.places.get(id);
      return place === undefined ? [id, 'missing'] : [id, place.kind, place.archived];
    }),
  });
  return `v1:${await sha256Hex(text)}`;
}

/** The subject's fingerprint as it stands now. */
export async function currentFingerprint(ctx: Ctx, drafts: readonly ProposalDraft[]): Promise<string> {
  const subject = subjectOf(drafts);
  return fingerprintOf(await loadSubjectStates(ctx, subject), subject);
}
