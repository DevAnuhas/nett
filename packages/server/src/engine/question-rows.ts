/** Question rows and the QuestionCard read model. */
import type { QuestionKind, QuestionOption } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import type { QuestionCard } from '../contracts.ts';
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
}

export const QUESTION_COLUMNS = `id, kind, status, prompt, detail, options, best_option_id, transaction_id, context,
  amount_minor, currency, urgent, created_at, group_key`;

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
  return rows.map((r) => {
    const minor = toMinorOrNull(r.amount_minor);
    return {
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
