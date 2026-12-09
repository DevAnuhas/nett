/**
 * A person's learned statement templates (`nett.learned_formats`, docs/learned-formats.md §3.4): read
 * through RLS, saved once, counted when used, retired when replaced. Layout only, never data.
 */
import { sha256Hex } from '@nett/core/reconcile/index.ts';
import { DATE_FORMATS } from '@nett/core/formats/dates.ts';
import { STATEMENT_TEMPLATE_SCHEMA } from '@nett/core/formats/statement-template.ts';
import type { StatementTemplate, TemplateDraft } from '@nett/core/formats/statement-template.ts';
import { locateHeader } from '@nett/core/formats/apply.ts';
import type { FormatCheck } from '@nett/core/formats/checks.ts';
import type { StatementTable } from '@nett/core/formats/table.ts';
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

export interface SaveActive {
  template: StatementTemplate;
  bankCode: string;
  accountId: string;
  callId: string;
}

/**
 * Saves a learned template as active. An active template for the same layout learned meanwhile
 * (another tab) wins: this one is not saved, and that one's id comes back.
 */
export async function saveActive(ctx: Ctx, save: SaveActive): Promise<string> {
  const key = await layoutKey(save.template);
  const [inserted] = await ctx.tx<{ id: string }[]>`
    insert into nett.learned_formats (kind, layout_key, bank_code, account_id, template, template_schema,
      status, call_id, prompt_version, created_at)
    values ('statement', ${key}, ${save.bankCode}, ${save.accountId}, ${ctx.tx.json(jsonValue(save.template))},
      ${STATEMENT_TEMPLATE_SCHEMA}, 'active', ${save.callId}, ${FORMAT_SETTINGS.promptVersion}, ${ctx.now})
    on conflict (owner_id, kind, layout_key) where status = 'active' do nothing
    returning id`;
  if (inserted !== undefined) return inserted.id;
  const [existing] = await ctx.tx<{ id: string }[]>`
    select id from nett.learned_formats
    where kind = 'statement' and status = 'active' and layout_key = ${key}`;
  if (existing === undefined) throw new Error('a learned template was neither saved nor found');
  return existing.id;
}

/**
 * Keeps a refused learning for the record: which check refused it. Only a refusal for dates that
 * read two ways keeps its layout, because the person's day-first or month-first answer reuses it
 * without a second call; every other keeps no heading, label or column.
 */
export async function saveRejected(
  ctx: Ctx,
  save: { draft: TemplateDraft; failure: FormatCheck; bankCode: string; accountId: string; callId: string },
): Promise<void> {
  const key = await layoutKey(save.draft);
  const { draft } = save;
  const kept =
    save.failure === 'ambiguous_dates' ? draft : { schema: draft.schema, container: draft.container };
  await ctx.tx`
    insert into nett.learned_formats (kind, layout_key, bank_code, account_id, template, template_schema,
      status, failure, call_id, prompt_version, created_at)
    values ('statement', ${key}, ${save.bankCode}, ${save.accountId}, ${ctx.tx.json(jsonValue(kept))},
      ${STATEMENT_TEMPLATE_SCHEMA}, 'rejected', ${save.failure}, ${save.callId}, ${FORMAT_SETTINGS.promptVersion}, ${ctx.now})`;
}

/** How long a day-first or month-first answer may reuse the layout it answers. */
const DATE_CHOICE_MS = 30 * 60 * 1000;

function isDraft(value: unknown): value is TemplateDraft {
  if (!isRecord(value)) return false;
  const { header, columns, amount, labels } = value;
  return (
    value.schema === STATEMENT_TEMPLATE_SCHEMA &&
    Array.isArray(header) &&
    header.every((h) => typeof h === 'string') &&
    isRecord(columns) &&
    isRecord(amount) &&
    isRecord(labels)
  );
}

/**
 * The layout this file was just learned as, refused only because its dates read two ways: the
 * newest such refusal of the last 30 minutes whose header the file has. Null: learn it afresh.
 */
export async function ambiguousDraft(
  ctx: Ctx,
  table: StatementTable,
): Promise<{ draft: TemplateDraft; callId: string | null } | null> {
  const rows = await ctx.tx<{ template: unknown; call_id: string | null }[]>`
    select template, call_id from nett.learned_formats
    where kind = 'statement' and status = 'rejected' and failure = 'ambiguous_dates'
      and created_at > ${new Date(ctx.now.getTime() - DATE_CHOICE_MS)}
    order by created_at desc, id desc`;
  for (const row of rows) {
    const { template } = row;
    const sameFile =
      isDraft(template) && template.container === table.container && template.delimiter === table.delimiter;
    if (sameFile && locateHeader(template.header, table) !== null) {
      return { draft: template, callId: row.call_id };
    }
  }
  return null;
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
