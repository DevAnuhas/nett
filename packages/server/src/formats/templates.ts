/**
 * A person's learned statement templates (`nett.learned_formats`, docs/learned-formats.md §3.4): read
 * through RLS, saved once, counted when used, retired when replaced. Layout only, never data.
 */
import { sha256Hex } from '@nett/core/reconcile/index.ts';
import { DATE_FORMATS } from '@nett/core/formats/dates.ts';
import { STATEMENT_TEMPLATE_SCHEMA } from '@nett/core/formats/statement-template.ts';
import type { StatementTemplate, TemplateDraft } from '@nett/core/formats/statement-template.ts';
import type { Ctx } from '../db.ts';
import { jsonValue } from '../engine/rows.ts';
import { FORMAT_SETTINGS } from './config.ts';

export interface TemplateRow {
  id: string;
  bankCode: string;
  /** The account it was learned for, while it exists. */
  accountId: string | null;
  template: StatementTemplate;
}

interface TemplateDbRow {
  id: string;
  bank_code: string;
  account_id: string | null;
  template: unknown;
  template_schema: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * A stored template this code can read: the current schema and the fields apply relies on. Anything
 * else (an older schema, a hand-edited row) is not read at all, so a file is never misread by it.
 */
export function isStatementTemplate(value: unknown, schema: number): value is StatementTemplate {
  if (schema !== STATEMENT_TEMPLATE_SCHEMA || !isRecord(value)) return false;
  const { header, columns, amount, labels, dateFormat } = value;
  return (
    value.schema === STATEMENT_TEMPLATE_SCHEMA &&
    Array.isArray(header) &&
    header.every((h) => typeof h === 'string') &&
    isRecord(columns) &&
    typeof columns.date === 'number' &&
    isRecord(amount) &&
    typeof amount.style === 'string' &&
    isRecord(labels) &&
    typeof dateFormat === 'string' &&
    DATE_FORMATS.some((f) => f === dateFormat)
  );
}

/** The person's active statement templates, oldest first (the first that matches a file wins). */
export async function activeStatementTemplates(ctx: Ctx): Promise<TemplateRow[]> {
  const rows = await ctx.tx<TemplateDbRow[]>`
    select id, bank_code, account_id, template, template_schema from nett.learned_formats
    where kind = 'statement' and status = 'active'
    order by created_at, id`;
  return rows.flatMap((r) =>
    isStatementTemplate(r.template, r.template_schema)
      ? [{ id: r.id, bankCode: r.bank_code, accountId: r.account_id, template: r.template }]
      : [],
  );
}

/** One layout, one key: the container, the CSV delimiter and the header labels. */
export async function layoutKey(
  template: Pick<TemplateDraft, 'container' | 'delimiter' | 'header'>,
): Promise<string> {
  return sha256Hex(JSON.stringify([template.container, template.delimiter, template.header]));
}

export interface SaveTemplate {
  template: StatementTemplate | TemplateDraft;
  bankCode: string;
  accountId: string;
  callId: string;
  /** Null: active. A check code: rejected, failed on the file it was learned from. */
  failure: string | null;
}

/**
 * Saves a learned template. An active template for the same layout learned meanwhile (another tab)
 * wins: this one is not saved, and that one's id comes back.
 */
export async function saveTemplate(ctx: Ctx, save: SaveTemplate): Promise<string> {
  const key = await layoutKey(save.template);
  const status = save.failure === null ? 'active' : 'rejected';
  const [inserted] = await ctx.tx<{ id: string }[]>`
    insert into nett.learned_formats (kind, layout_key, bank_code, account_id, template, template_schema,
      status, failure, call_id, prompt_version, created_at)
    values ('statement', ${key}, ${save.bankCode}, ${save.accountId}, ${ctx.tx.json(jsonValue(save.template))},
      ${STATEMENT_TEMPLATE_SCHEMA}, ${status}, ${save.failure}, ${save.callId}, ${FORMAT_SETTINGS.promptVersion}, ${ctx.now})
    on conflict (owner_id, kind, layout_key) where status = 'active' do nothing
    returning id`;
  if (inserted !== undefined) return inserted.id;
  const [existing] = await ctx.tx<{ id: string }[]>`
    select id from nett.learned_formats
    where kind = 'statement' and status = 'active' and layout_key = ${key}`;
  if (existing === undefined) throw new Error('a learned template was neither saved nor found');
  return existing.id;
}

/** Counts a use: code read a file with this template. */
export async function markUsed(ctx: Ctx, id: string): Promise<void> {
  await ctx.tx`update nett.learned_formats set uses = uses + 1, last_used_at = ${ctx.now} where id = ${id}`;
}

/** Retires the active template of a layout, so the layout can be learned again. */
export async function retireLayout(
  ctx: Ctx,
  template: Pick<TemplateDraft, 'container' | 'delimiter' | 'header'>,
): Promise<void> {
  const key = await layoutKey(template);
  await ctx.tx`
    update nett.learned_formats set status = 'retired', retired_at = ${ctx.now}
    where kind = 'statement' and status = 'active' and layout_key = ${key}`;
}
