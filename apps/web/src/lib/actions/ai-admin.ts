'use server';

import { notFound } from 'next/navigation';
import { refresh } from 'next/cache';
import { z } from 'zod';
import { audited, NettError } from '@nett/server';
import { writeAiAdmin } from '@nett/server/ai/admin.ts';
import { getViewer } from '@/lib/data/viewer';
import { getSql, keepAlive, WRITE_ACQUIRE_TIMEOUT_MS } from '@/lib/server/db';
import type { ActionResult } from '@/lib/data/result';
import { toUiError, uiError } from '@/lib/ui-error';

const SETTINGS = z
  .object({
    enabled: z.boolean().optional(),
    capMicroUsd: z.number().int().min(0).max(5_000_000).optional(),
  })
  .strict()
  .refine((input) => input.enabled !== undefined || input.capMicroUsd !== undefined);

export async function updateAiAdminAction(input: unknown): Promise<ActionResult<null>> {
  const viewer = await getViewer();
  if (viewer.kind !== 'user') notFound();
  const parsed = SETTINGS.safeParse(input);
  if (!parsed.success) return { ok: false, error: uiError('invalid_input') };
  try {
    await keepAlive(
      audited(
        getSql(),
        viewer.actor,
        {
          action: 'admin.ai_settings',
          acquireTimeoutMs: WRITE_ACQUIRE_TIMEOUT_MS,
          detail: parsed.data,
        },
        async (ctx) => writeAiAdmin(ctx, parsed.data),
      ),
    );
  } catch (error) {
    if (error instanceof NettError && error.code === 'not_found') notFound();
    return {
      ok: false,
      error: toUiError(error, {}, (refusal) =>
        refusal.code === 'conflict' ? { title: 'Cap reached', message: refusal.message } : undefined,
      ),
    };
  }
  refresh();
  return { ok: true, data: null };
}
