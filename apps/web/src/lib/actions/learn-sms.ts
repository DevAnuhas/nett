'use server';
/**
 * Learning a bank message's wording (D-131, docs/learned-formats.md §8.2), from one message Nett
 * stored from a sender the person added and could not read. While learning is off it refuses
 * before anything else: no read, no call, no audit row. `learnSmsFormat` audits itself as
 * web.learn_sms_format, with the outcome only, never the message.
 */
import { refresh } from 'next/cache';
import { z } from 'zod';
import { formats, NettError, openAiPorts } from '@nett/server';
import { serverEnv } from '@/env';
import type { ActionResult } from '@/lib/data/result';
import { getViewer } from '@/lib/data/viewer';
import { getSql, keepAlive } from '@/lib/server/db';
import { logServerError } from '@/lib/server/log';
import { LEARN_SMS_OVERRIDES, learnSmsRefusal } from '@/lib/settings/learn-sms';
import type { LearnSmsResult } from '@/lib/settings/learn-sms';
import { toUiError, uiError } from '@/lib/ui-error';

const ORIGINAL_ID = z.uuid();

/** Learns the message's wording and reads the message by it; the page then refreshes its list. */
export async function learnSmsAction(originalId: unknown): Promise<ActionResult<LearnSmsResult>> {
  if (!formats.formatLearningOn()) {
    return { ok: false, error: uiError('ai_unavailable', LEARN_SMS_OVERRIDES) };
  }
  const parsed = ORIGINAL_ID.safeParse(originalId);
  if (!parsed.success) return { ok: false, error: uiError('invalid_input') };
  const viewer = await getViewer();
  if (viewer.kind === 'fixture') return { ok: false, error: uiError('ai_unavailable', LEARN_SMS_OVERRIDES) };
  try {
    const result = await keepAlive(
      formats.learnSmsFormat(
        getSql(),
        { actor: viewer.actor, audit: { action: 'web.learn_sms_format' } },
        openAiPorts(serverEnv().OPENAI_API_KEY ?? null),
        { originalId: parsed.data, now: viewer.now },
      ),
    );
    refresh();
    return { ok: true, data: result };
  } catch (error) {
    if (!(error instanceof NettError)) logServerError('web.learn_sms_format', error);
    return { ok: false, error: toUiError(error, LEARN_SMS_OVERRIDES, learnSmsRefusal) };
  }
}
