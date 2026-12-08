import { CATEGORY_SETTINGS, EXPLAIN_SETTINGS } from './config.ts';
import { timingSafeEqualText } from '../platform/tokens.ts';
import { json } from '../platform/http.ts';

/** An operator check of model access. This sends no prompt and creates no inference. */
export async function checkOpenAiModel(apiKey: string | null, send = fetch): Promise<boolean> {
  const { model } = EXPLAIN_SETTINGS;
  const key = apiKey?.trim() ?? '';
  if (key === '' || model !== CATEGORY_SETTINGS.model) return false;
  try {
    const response = await send(`https://api.openai.com/v1/models/${encodeURIComponent(model)}`, {
      headers: { authorization: `Bearer ${key}` },
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return false;
    }
    const body: unknown = await response.json();
    return typeof body === 'object' && body !== null && Reflect.get(body, 'id') === model;
  } catch {
    return false;
  }
}

/** The Edge adapter shares this check only with callers holding its server-side project key. */
export async function edgeModelCheck(
  request: Request,
  config: { projectKey: string | null; apiKey: string | null },
  send = fetch,
): Promise<Response> {
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, { allow: 'POST' });
  const token = request.headers.get('apikey') ?? '';
  if (config.projectKey === null || !(await timingSafeEqualText(token, config.projectKey))) {
    return json({ error: 'unauthorized' }, 401);
  }
  const modelAccessible = await checkOpenAiModel(config.apiKey, send);
  return json({ modelAccessible }, modelAccessible ? 200 : 503, { 'cache-control': 'no-store' });
}
