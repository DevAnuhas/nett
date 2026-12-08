import { runAiLaunchSmoke } from '@nett/server/ai/launch-smoke.ts';
import { openAiPorts } from '@nett/server/ai/openai.ts';
import { json } from '@nett/server/platform/http.ts';
import { checkCronSecret } from '@nett/server/platform/routes.ts';
import { isUuid } from '@nett/server/platform/validate.ts';
import { serverEnv } from '@/env';
import { getSql, keepAlive } from '@/lib/server/db';

export const maxDuration = 30;

/** Separately armed, authenticated and one-shot. The owner and payment cannot come from the request. */
export async function POST(request: Request): Promise<Response> {
  const env = serverEnv();
  if (env.VERCEL_ENV !== 'production') return json({ error: 'unavailable' }, 404);
  const denied = await checkCronSecret(request, env.CRON_SECRET);
  if (denied !== null) return denied;
  const ownerId = env.NETT_AI_SMOKE_OWNER_ID;
  const ports = openAiPorts(env.OPENAI_API_KEY ?? null);
  if (ownerId === undefined || !isUuid(ownerId) || ports === null) {
    return json({ status: 'unarmed' }, 409);
  }
  try {
    const receipt = await keepAlive(runAiLaunchSmoke(getSql(), ownerId, ports));
    return json(receipt, receipt.status === 'accepted' ? 200 : 503, { 'cache-control': 'no-store' });
  } catch {
    // Once admission commits, a lost or ambiguous result never permits another attempt.
    return json({ status: 'unavailable' }, 503);
  }
}
