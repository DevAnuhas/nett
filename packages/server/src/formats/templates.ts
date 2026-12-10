/**
 * A person's learned statement templates (`nett.learned_formats`, docs/learned-formats.md §3.4): read
 * through RLS, saved once, counted when used, retired when replaced. Layout only, never data.
 */
import { sha256Hex } from '@nett/core/reconcile/index.ts';
import { DATE_FORMATS } from '@nett/core/formats/dates.ts';
import { PDF_READER } from '@nett/core/formats/pdf-table.ts';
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
  // A PDF template's columns count the cells of one reader: no other reads it (§3.2).
  const readable = value.container !== 'pdf_text' || value.reader === PDF_READER;
  return (
    readable &&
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

/**
 * Whether the person has a saved PDF layout this reader can use: then a PDF is opened even with
 * learning off (§2.5). A layout another reader version made reads nothing, so it opens nothing.
 */
export async function hasPdfLayout(ctx: Ctx): Promise<boolean> {
  const rows = await ctx.tx<{ found: boolean }[]>`
    select exists (
      select 1 from nett.learned_formats
      where kind = 'statement' and status = 'active' and template ->> 'container' = 'pdf_text'
        and template ->> 'reader' = ${PDF_READER}
    ) as found`;
  return rows[0]?.found === true;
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

/** One layout, one key: the container, the CSV delimiter, a PDF's reader, and the header labels. */
export async function layoutKey(
  template: Pick<TemplateDraft, 'container' | 'delimiter' | 'header' | 'reader'>,
): Promise<string> {
  const { container, delimiter, header } = template;
  // A spreadsheet's key is as it always was; a PDF's names the reader that made its cells.
  const parts =
    container === 'pdf_text'
      ? [container, delimiter, template.reader ?? null, header]
      : [container, delimiter, header];
  return sha256Hex(JSON.stringify(parts));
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
 * Refusals the person answers (day first or month first; whether a card's balance is owed): their
 * layout is kept so the answer needs no second call, for at most ANSWER_WINDOW_MS, then stripped.
 */
const ASKED: readonly FormatCheck[] = ['ambiguous_dates', 'card_direction'];

/** How long an answer may reuse the layout it answers. */
const ANSWER_WINDOW_MS = 30 * 60 * 1000;

/**
 * Keeps a refused learning for the record: which check refused it. Only a refusal the person
 * answers keeps its layout (ASKED); every other keeps no heading, label or column.
 */
export async function saveRejected(
  ctx: Ctx,
  save: { draft: TemplateDraft; failure: FormatCheck; bankCode: string; accountId: string; callId: string },
): Promise<void> {
  const key = await layoutKey(save.draft);
  const { draft } = save;
  const kept = ASKED.includes(save.failure) ? draft : { schema: draft.schema, container: draft.container };
  await ctx.tx`
    insert into nett.learned_formats (kind, layout_key, bank_code, account_id, template, template_schema,
      status, failure, call_id, prompt_version, created_at)
    values ('statement', ${key}, ${save.bankCode}, ${save.accountId}, ${ctx.tx.json(jsonValue(kept))},
      ${STATEMENT_TEMPLATE_SCHEMA}, 'rejected', ${save.failure}, ${save.callId}, ${FORMAT_SETTINGS.promptVersion}, ${ctx.now})`;
}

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
 * The layout this file was just learned as, refused only for a question the person answers: the
 * newest such refusal of the answer window, of the same file type, whose header the file has.
 * Null: learn it afresh.
 */
export async function pendingDraft(
  ctx: Ctx,
  table: StatementTable,
): Promise<{ id: string; draft: TemplateDraft; callId: string | null } | null> {
  const rows = await ctx.tx<{ id: string; template: unknown; call_id: string | null }[]>`
    select id, template, call_id from nett.learned_formats
    where kind = 'statement' and status = 'rejected' and failure = any(${[...ASKED]}::text[])
      and created_at > ${new Date(ctx.now.getTime() - ANSWER_WINDOW_MS)}
    order by created_at desc, id desc`;
  for (const row of rows) {
    const { template } = row;
    const sameFile =
      isDraft(template) && template.container === table.container && template.delimiter === table.delimiter;
    if (sameFile && locateHeader(template.header, table) !== null) {
      return { id: row.id, draft: template, callId: row.call_id };
    }
  }
  return null;
}

/**
 * Strips kept layouts: each refusal stays on record (its check, call and file type) with no heading,
 * label or column. Rows are insert-only for the person, so a refusal is replaced, not edited.
 */
async function strip(ctx: Ctx, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  await ctx.tx`
    with gone as (
      delete from nett.learned_formats where id = any(${[...ids]}::uuid[]) and status = 'rejected'
      returning kind, layout_key, bank_code, account_id, template, template_schema, status, failure,
        call_id, prompt_version, created_at)
    insert into nett.learned_formats (kind, layout_key, bank_code, account_id, template, template_schema,
      status, failure, call_id, prompt_version, created_at)
    select kind, layout_key, bank_code, account_id,
      jsonb_build_object('schema', template->'schema', 'container', template->'container'),
      template_schema, status, failure, call_id, prompt_version, created_at
    from gone`;
}

/** Strips the layout an answer just used: it is never needed again. */
export async function stripAnswered(ctx: Ctx, id: string): Promise<void> {
  await strip(ctx, [id]);
}

/** Strips every kept layout older than the answer window: an unanswered question keeps nothing. */
export async function stripExpired(ctx: Ctx): Promise<void> {
  const rows = await ctx.tx<{ id: string }[]>`
    select id from nett.learned_formats
    where kind = 'statement' and status = 'rejected' and template ? 'header'
      and created_at <= ${new Date(ctx.now.getTime() - ANSWER_WINDOW_MS)}`;
  await strip(
    ctx,
    rows.map((r) => r.id),
  );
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
