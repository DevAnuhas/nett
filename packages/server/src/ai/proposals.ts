/**
 * Proposal rows (docs/ai.md §6, §13.6): read, locked and written through RLS in the caller's
 * transaction, and shown as the contract's views. Only this module and its callers in ai/ touch
 * `nett.ai_proposals`.
 *
 * - `turns`: the person's words and each answer, with the follow-up it answered.
 * - `follow_up`: the follow-up waiting for an answer, with what a new-person one asked about.
 * - `before_state`: what Undo puts back (each changed payment's classification before Confirm, the
 *   people Confirm created by their keys, the links it made).
 * - `confirmed_fingerprint`: each entry's state right after Confirm (subject.ts), for Undo.
 */
import type { TxnKind } from '@nett/core/types.ts';
import type {
  ConfirmResult,
  ExplainResult,
  ProposalDraft,
  ProposalRefusal,
  RememberOffer,
} from '../contracts-ai.ts';
import type { Ctx } from '../db.ts';
import type { StoredLine } from '../engine/reclassify.ts';
import { jsonValue } from '../engine/rows.ts';
import { NettError } from '../errors.ts';
import { isUuid } from '../platform/validate.ts';
import type { EntryVersion } from '../engine/undo-check.ts';
import { publicFollowUp } from './follow-ups.ts';
import type { FollowUpRecord } from './follow-ups.ts';
import type { ClassificationState } from './subject.ts';

/** One of the person's turns: their words, or an answer to the follow-up it names. */
export interface Turn {
  text: string;
  answering: FollowUpRecord | null;
}

/** A changed payment as it was before Confirm: what Undo restores. */
export interface PaymentBefore {
  lines: StoredLine[];
  kind: TxnKind;
  ruleId: string | null;
  confidence: number;
  classifiedVia: string;
  /** Classify questions open on it before Confirm (a repayment's own question): Undo asks again. */
  openQuestionKinds: ('categorize' | 'transfer_or_spend')[];
}

export interface BeforeState {
  payments: Record<string, PaymentBefore>;
  /** New people Confirm created, key ('new:1') to their place id: Remember resolves them. */
  newPeople: Record<string, string>;
  /** The links Confirm made (repayment settles payment). */
  links: { from: string; to: string }[];
}

export interface ConfirmedFingerprint {
  changed: Record<string, ClassificationState>;
  created: Record<string, EntryVersion>;
}

export interface ProposalRow {
  id: string;
  question_id: string;
  transaction_id: string;
  source: 'explain' | 'memory';
  memory_fact_id: string | null;
  version: number;
  status: 'open' | 'confirmed' | 'undone';
  turns: Turn[];
  drafts: ProposalDraft[];
  follow_up: FollowUpRecord | null;
  remember_offer: RememberOffer | null;
  subject_fingerprint: string;
  expires_at: Date | null;
  confirm_result: ConfirmResult | null;
  before_state: BeforeState | null;
  confirmed_fingerprint: ConfirmedFingerprint | null;
  remembered_fact_id: string | null;
  remembered_at: Date | null;
  text_cleared_at: Date | null;
}

const COLUMNS = `id, question_id, transaction_id, source, memory_fact_id, version, status, turns, drafts,
  follow_up, remember_offer, subject_fingerprint, expires_at, confirm_result, before_state,
  confirmed_fingerprint, remembered_fact_id, remembered_at, text_cleared_at`;

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((v: unknown) => canonical(v));
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .toSorted(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, v]) => [k, canonical(v)]),
  );
}

/** Whether two JSON values are equal, whatever their key order (jsonb reorders keys). */
export function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}

/** What postgres.js takes for a jsonb parameter. */
type JsonParameter = ReturnType<Ctx['tx']['json']>;

/** A value for a jsonb column (our own shapes, checked as JSON on the way in). */
export function asJson(ctx: Ctx, value: unknown): JsonParameter {
  return ctx.tx.json(jsonValue(value));
}

/** A value for a nullable jsonb column: SQL null for null. */
export function asJsonOrNull(ctx: Ctx, value: unknown): JsonParameter | null {
  return value === null ? null : ctx.tx.json(jsonValue(value));
}

/** The proposal (locked `for update` when asked), or null when the person has none with this id. */
export async function proposalRow(
  ctx: Ctx,
  id: string,
  opts: { lock?: boolean } = {},
): Promise<ProposalRow | null> {
  if (!isUuid(id)) return null;
  const rows = await ctx.tx.unsafe<ProposalRow[]>(
    `select ${COLUMNS} from nett.ai_proposals where id = $1${opts.lock === true ? ' for update' : ''}`,
    [id.toLowerCase()],
  );
  return rows[0] ?? null;
}

/**
 * Locks every proposal of the proposal's question that a Confirm could close (the open ones) and
 * the proposal itself, in id order, so two Confirms on one question never deadlock; then returns
 * the proposal, read under the lock.
 */
export async function lockQuestionProposals(ctx: Ctx, id: string): Promise<ProposalRow | null> {
  const peek = await proposalRow(ctx, id);
  if (peek === null) return null;
  await ctx.tx`
    select id from nett.ai_proposals
    where question_id = ${peek.question_id} and (status = 'open' or id = ${peek.id})
    order by id for update`;
  return proposalRow(ctx, peek.id);
}

/** A proposal version from input: a whole number from 1 (`invalid_input` otherwise). */
export function requireVersion(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) {
    throw new NettError('invalid_input', 'the version is a whole number from 1');
  }
  return value;
}

/** An open proposal past its expiry (a memory proposal never expires). */
export function isExpired(row: Pick<ProposalRow, 'status' | 'expires_at'>, now: Date): boolean {
  return row.status === 'open' && row.expires_at !== null && row.expires_at.getTime() <= now.getTime();
}

export function expired(): NettError {
  return new NettError('not_found', 'This expired. Explain it again.');
}

export function proposalNotFound(): NettError {
  return new NettError('not_found', 'Nett has no such proposal.');
}

const REFUSALS: Readonly<Record<ProposalRefusal, string>> = {
  moved_on: 'This changed since you saw it. Look at it again before you confirm.',
  follow_up_pending: 'Answer the question first.',
  stale: 'The payment changed since this was worked out. Explain it again.',
  confirmed: 'This is already confirmed.',
  not_confirmed: 'Confirm this first.',
  undone: 'This was undone.',
  nothing_to_remember: 'There is nothing to remember from this.',
  already_remembered: 'Nett remembered this already, and the fact was deleted since.',
};

/** A refusal: `conflict` with `detail.refusal`, in words people can read. */
export function refused(refusal: ProposalRefusal): NettError {
  return new NettError('conflict', REFUSALS[refusal], { refusal });
}

/**
 * `stale` in the words that fit its proposal: a memory proposal was never explained, so its message
 * says the payment changed since the remembered split was filled in (docs/ai.md §6, §7).
 */
export function staleFor(source: ProposalRow['source']): NettError {
  if (source === 'explain') return refused('stale');
  return new NettError(
    'conflict',
    'This payment changed since Nett filled in your usual split. Choose an answer, or write what happened.',
    { refusal: 'stale' },
  );
}

/** The answer Explain and Answer give. */
export function explainView(
  row: Pick<ProposalRow, 'id' | 'version' | 'drafts' | 'follow_up' | 'remember_offer'>,
  understood: boolean,
): ExplainResult {
  return {
    proposalId: row.id,
    version: row.version,
    understood,
    followUp: publicFollowUp(row.follow_up),
    preview: row.drafts,
    remember: row.remember_offer,
  };
}

/** The asked-about names of every new-person follow-up so far (lower case). */
export function askedNames(turns: readonly Turn[], pending: FollowUpRecord | null): string[] {
  const asked = [...turns.map((t) => t.answering), pending];
  return asked.flatMap((f) => (f?.kind === 'new_person' && f.about !== null ? [f.about.toLowerCase()] : []));
}
