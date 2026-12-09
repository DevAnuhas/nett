/** The admin view contains only aggregate and configuration fields. */
import type { Ctx } from '../db.ts';
import { one } from '../db.ts';
import { NettError } from '../errors.ts';

interface AiAdminSettings {
  global_enabled: boolean;
  disabled_reason: 'manual' | 'cap' | null;
  daily_cap_micro_usd: number;
  today_micro_usd: number;
}

interface AiCallCounts {
  day: string;
  kind: 'category' | 'explanation' | 'statement_format' | 'sms_format';
  model: string;
  prompt_version: string;
  calls: number;
  timeouts: number;
  outages: number;
  invalid_outputs: number;
  cost_micro_usd: number;
  p50_ms: number | null;
  p95_ms: number | null;
}

interface AiDecisionCounts {
  day: string;
  model: string;
  prompt_version: string;
  threshold_version: string;
  auto_filed: number;
  asked: number;
  unavailable: number;
  corrected: number;
}

export interface AiAdminSnapshot {
  settings: AiAdminSettings | null;
  calls: AiCallCounts[];
  decisions: AiDecisionCounts[];
  failures: { day: string; source: 'call' | 'job'; error: string; count: number }[];
}

async function requireOperator(ctx: Ctx): Promise<void> {
  const row = one(await ctx.tx<{ allowed: boolean }[]>`select nett.is_admin() as allowed`, 'admin check');
  if (!row.allowed) throw new NettError('not_found', 'Page not found.');
}

export async function readAiAdmin(ctx: Ctx): Promise<AiAdminSnapshot> {
  await requireOperator(ctx);
  const row = one(
    await ctx.tx<{ snapshot: AiAdminSnapshot }[]>`
    select nett.admin_ai_snapshot() as snapshot`,
    'AI metrics',
  );
  return row.snapshot;
}

export async function writeAiAdmin(
  ctx: Ctx,
  settings: { enabled?: boolean; capMicroUsd?: number },
): Promise<void> {
  await requireOperator(ctx);
  const row = one(
    await ctx.tx<{ changed: boolean }[]>`
    select nett.admin_ai_settings(${settings.enabled ?? null}, ${settings.capMicroUsd ?? null}) as changed`,
    'AI settings',
  );
  if (!row.changed) throw new NettError('conflict', 'Today’s available budget is exhausted.');
}
