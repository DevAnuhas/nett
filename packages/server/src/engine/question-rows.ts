/** Question rows and the QuestionCard read model. */
import type { QuestionKind, QuestionOption } from '@nett/core/types.ts';
import { cardProposals } from '../ai/memory-cards.ts';
import type { Ctx } from '../db.ts';
import type { QuestionCard, QuestionPreselection, QuestionProvenance } from '../contracts.ts';
import { NettError } from '../errors.ts';
import type { Places } from './places.ts';
import { isUuid, toInstant, toMinorOrNull } from './rows.ts';
import { loadListItems } from './views.ts';

export interface QuestionDbRow {
  id: string;
  kind: QuestionKind;
  status: 'open' | 'answered' | 'dismissed' | 'auto_resolved' | 'superseded';
  prompt: string;
  detail: string | null;
  options: QuestionOption[];
  best_option_id: string | null;
  transaction_id: string | null;
  context: Record<string, unknown>;
  amount_minor: unknown;
  currency: string | null;
  urgent: boolean;
  created_at: Date;
  group_key: string | null;
  provenance: QuestionProvenance;
  preselected_option_id: string | null;
}

export const QUESTION_COLUMNS = `id, kind, status, prompt, detail, options, best_option_id, transaction_id, context,
  amount_minor, currency, urgent, created_at, group_key, provenance, preselected_option_id`;

/**
 * The pre-selection as the contract pairs it: an option exactly when there is a provenance (the
 * database checks the same pairing; phase B3 writes them, until then every question reads none).
 */
export function preselectionOf(
  row: Pick<QuestionDbRow, 'provenance' | 'preselected_option_id'>,
): QuestionPreselection {
  if (row.provenance === 'none' || row.preselected_option_id === null) {
    return { provenance: 'none', preselectedOptionId: null };
  }
  return { provenance: row.provenance, preselectedOptionId: row.preselected_option_id };
}

export async function loadQuestionRow(
  ctx: Ctx,
  id: string,
  opts: { lock?: boolean } = {},
): Promise<QuestionDbRow | null> {
  if (!isUuid(id)) return null;
  const rows = await ctx.tx.unsafe<QuestionDbRow[]>(
    `select ${QUESTION_COLUMNS} from nett.questions where id = $1${opts.lock === true ? ' for update' : ''}`,
    [id],
  );
  return rows[0] ?? null;
}

/**
 * Locks transactions in id order (`for no key update`: what a plain UPDATE of them takes anyway).
 * Every writer that touches a transaction and then its questions (SMS join, statement import,
 * Undo, edits) takes the transaction first, so whoever locks a question must too.
 */
export async function lockTransactions(ctx: Ctx, ids: readonly (string | null)[]): Promise<Set<string>> {
  const wanted = [...new Set(ids.filter((id): id is string => id !== null && isUuid(id)))].toSorted();
  if (wanted.length === 0) return new Set();
  const rows = await ctx.tx<{ id: string }[]>`
    select id from nett.transactions where id = any(${wanted}::uuid[]) order by id for no key update`;
  return new Set(rows.map((r) => r.id));
}

/**
 * A question to answer: its transaction locked first, then the question itself (`for update`).
 * Null when the user has no such question; `conflict` when it moved to another transaction while
 * this waited (it never does today; this keeps the order honest if it ever does).
 */
/**
 * The question's transaction, then the question, re-read under the lock. `before` takes any
 * account posting locks the answer will need first, from the unlocked read: an SMS or import holds
 * those while it locks transactions, so they come before the transaction here too (D-070).
 */
export async function lockQuestionForAnswer(
  ctx: Ctx,
  id: string,
  before?: (peek: QuestionDbRow) => Promise<void>,
): Promise<QuestionDbRow | null> {
  const peek = await loadQuestionRow(ctx, id);
  if (peek === null) return null;
  if (before !== undefined) await before(peek);
  await lockTransactions(ctx, [peek.transaction_id]);
  const row = await loadQuestionRow(ctx, id, { lock: true });
  if (row !== null && row.transaction_id !== peek.transaction_id) {
    throw new NettError('conflict', 'this question changed while it was being answered: read it again');
  }
  return row;
}

export async function questionCards(
  ctx: Ctx,
  places: Places,
  rows: readonly QuestionDbRow[],
): Promise<QuestionCard[]> {
  const items = await loadListItems(
    ctx,
    places,
    rows.flatMap((r) => (r.transaction_id === null ? [] : [r.transaction_id])),
  );
  const proposals = await cardProposals(
    ctx,
    rows.map((r) => r.id),
  );
  return rows.map((r) => {
    const minor = toMinorOrNull(r.amount_minor);
    return {
      ...preselectionOf(r),
      proposal: proposals.get(r.id) ?? null,
      id: r.id,
      kind: r.kind,
      prompt: r.prompt,
      detail: r.detail,
      options: r.options,
      bestOptionId: r.best_option_id ?? r.options[0]?.id ?? 'other',
      amount: minor === null || r.currency === null ? null : { minor, currency: r.currency.trim() },
      urgent: r.urgent,
      transaction: r.transaction_id === null ? null : (items.get(r.transaction_id) ?? null),
      createdAt: toInstant(r.created_at),
    };
  });
}

/** A string or string[] from a question's context (written by the engine itself). */
export function contextString(context: Record<string, unknown>, key: string): string | null {
  const value = context[key];
  return typeof value === 'string' ? value : null;
}

export function contextStrings(context: Record<string, unknown>, key: string): string[] {
  const value = context[key];
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

export { cardProposals } from '../ai/memory-cards.ts';
