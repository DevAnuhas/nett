/**
 * A person's learned SMS wordings (`nett.learned_formats` kind 'sms', docs/learned-formats.md §3.3):
 * read through RLS per sender, saved once, counted when used. Wording only, never a message.
 */
import { applySmsTemplate, SMS_TEMPLATE_SCHEMA, SMS_KINDS, smsSkeleton } from '@nett/core/formats/sms.ts';
import type { SmsContext, SmsRead, SmsTemplate } from '@nett/core/formats/sms.ts';
import { sha256Hex } from '@nett/core/reconcile/index.ts';
import { normalizeSender } from '@nett/core/sender.ts';
import type { Ctx } from '../db.ts';
import { jsonValue } from '../engine/rows.ts';
import { FORMAT_SETTINGS } from './config.ts';

export interface SmsTemplateRow {
  id: string;
  template: SmsTemplate;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A stored SMS template this code can read (the current schema, the fields apply relies on). */
export function isSmsTemplate(value: unknown, schema: number): value is SmsTemplate {
  if (schema !== SMS_TEMPLATE_SCHEMA || !isRecord(value)) return false;
  return (
    value.schema === SMS_TEMPLATE_SCHEMA &&
    typeof value.sender === 'string' &&
    SMS_KINDS.some((k) => k === value.kind) &&
    Array.isArray(value.parts) &&
    isRecord(value.currency)
  );
}

/** The person's active templates for one sender, oldest first. */
export async function smsTemplatesFor(ctx: Ctx, sender: string): Promise<SmsTemplateRow[]> {
  const rows = await ctx.tx<{ id: string; template: unknown; template_schema: number }[]>`
    select id, template, template_schema from nett.learned_formats
    where kind = 'sms' and status = 'active' and template->>'sender' = ${normalizeSender(sender)}
    order by created_at, id`;
  return rows.flatMap((r) =>
    isSmsTemplate(r.template, r.template_schema) ? [{ id: r.id, template: r.template }] : [],
  );
}

export type LearnedSmsRead = { row: SmsTemplateRow; read: Exclude<SmsRead, { kind: 'no_match' }> } | null;

/** The message read by the first of the sender's templates that matches it; null when none does. */
export async function readLearnedSms(ctx: Ctx, text: string, sms: SmsContext): Promise<LearnedSmsRead> {
  for (const row of await smsTemplatesFor(ctx, sms.sender)) {
    const read = applySmsTemplate(row.template, text, sms);
    if (read.kind !== 'no_match') return { row, read };
  }
  return null;
}

export async function smsLayoutKey(template: SmsTemplate): Promise<string> {
  return sha256Hex(smsSkeleton(template));
}

/** Saves a learned wording; one learned meanwhile for the same wording wins, and its id comes back. */
export async function saveSmsTemplate(
  ctx: Ctx,
  save: { template: SmsTemplate; bankCode: string; accountId: string | null; callId: string },
): Promise<string> {
  const key = await smsLayoutKey(save.template);
  const [inserted] = await ctx.tx<{ id: string }[]>`
    insert into nett.learned_formats (kind, layout_key, bank_code, account_id, template, template_schema,
      status, call_id, prompt_version, created_at)
    values ('sms', ${key}, ${save.bankCode}, ${save.accountId}, ${ctx.tx.json(jsonValue(save.template))},
      ${SMS_TEMPLATE_SCHEMA}, 'active', ${save.callId}, ${FORMAT_SETTINGS.smsPromptVersion}, ${ctx.now})
    on conflict (owner_id, kind, layout_key) where status = 'active' do nothing
    returning id`;
  if (inserted !== undefined) return inserted.id;
  const [existing] = await ctx.tx<{ id: string }[]>`
    select id from nett.learned_formats where kind = 'sms' and status = 'active' and layout_key = ${key}`;
  if (existing === undefined) throw new Error('a learned SMS wording was neither saved nor found');
  return existing.id;
}

/** A wording the model learned that code refused: kept as rejected, with no template worth reading. */
export async function rejectSmsTemplate(
  ctx: Ctx,
  reject: { sender: string; bankCode: string; failure: string; callId: string },
): Promise<void> {
  const key = await sha256Hex(`rejected:${reject.sender}:${reject.callId}`);
  await ctx.tx`
    insert into nett.learned_formats (kind, layout_key, bank_code, template, template_schema, status, failure,
      call_id, prompt_version, created_at)
    values ('sms', ${key}, ${reject.bankCode}, ${ctx.tx.json({ schema: SMS_TEMPLATE_SCHEMA, sender: reject.sender })},
      ${SMS_TEMPLATE_SCHEMA}, 'rejected', ${reject.failure}, ${reject.callId}, ${FORMAT_SETTINGS.smsPromptVersion}, ${ctx.now})`;
}
