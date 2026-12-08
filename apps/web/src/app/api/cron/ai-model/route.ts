import { checkOpenAiModel } from '@nett/server/ai/provider-check.ts';
import { EXPLAIN_SETTINGS } from '@nett/server/ai/config.ts';
import { json } from '@nett/server/platform/http.ts';
import { checkCronSecret } from '@nett/server/platform/routes.ts';
import { serverEnv } from '@/env';

async function checkEdge(projectUrl: string, projectKey: string): Promise<boolean> {
  const url = new URL('/functions/v1/app/ops/ai-model', projectUrl);
  if (url.protocol !== 'https:') return false;
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { authorization: `Bearer ${projectKey}`, apikey: projectKey },
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });
    const body: unknown = response.ok ? await response.json() : null;
    if (!response.ok) await response.body?.cancel();
    return typeof body === 'object' && body !== null && Reflect.get(body, 'modelAccessible') === true;
  } catch {
    return false;
  }
}

/** Production-only operator preflight. The backend keys stay in their existing runtimes. */
export async function POST(request: Request): Promise<Response> {
  const env = serverEnv();
  if (env.VERCEL_ENV !== 'production') return json({ error: 'unavailable' }, 404);
  const denied = await checkCronSecret(request, env.CRON_SECRET);
  if (denied !== null) return denied;
  const [web, edge] = await Promise.all([
    checkOpenAiModel(env.OPENAI_API_KEY ?? null),
    checkEdge(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SECRET_KEY),
  ]);
  return json({ model: EXPLAIN_SETTINGS.model, web, edge }, web && edge ? 200 : 503, {
    'cache-control': 'no-store',
  });
}
