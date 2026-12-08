import { describe, expect, it, vi } from 'vitest';
import { EXPLAIN_SETTINGS } from '../../../src/ai/config.ts';
import { checkOpenAiModel, edgeModelCheck } from '../../../src/ai/provider-check.ts';

const MODEL = EXPLAIN_SETTINGS.model;
const CONFIG = { storageKey: 'synthetic-project-key', apiKey: 'synthetic-model-key' };

function request(method: string, token?: string): Request {
  return new Request('https://synthetic.invalid/app/ops/ai-model', {
    method,
    headers: token === undefined ? undefined : { authorization: `Bearer ${token}` },
  });
}

describe('model access qualification', () => {
  it('uses the fixed non-inference endpoint and returns only the access verdict', async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ id: MODEL, private: 'discard' }));
    const result = await edgeModelCheck(request('POST', CONFIG.storageKey), CONFIG, send);
    expect(result.status).toBe(200);
    await expect(result.json()).resolves.toStrictEqual({ modelAccessible: true });
    const [[url, init] = []] = send.mock.calls;
    expect(url).toBe(`https://api.openai.com/v1/models/${MODEL}`);
    expect(init).toMatchObject({
      headers: { authorization: `Bearer ${CONFIG.apiKey}` },
      redirect: 'error',
    });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('does no provider work when the method or internal credential is wrong', async () => {
    const send = vi.fn<typeof fetch>();
    const ineligible = [
      edgeModelCheck(request('GET', CONFIG.storageKey), CONFIG, send),
      edgeModelCheck(request('POST'), CONFIG, send),
      edgeModelCheck(request('POST', 'user-session'), CONFIG, send),
      edgeModelCheck(request('POST', CONFIG.storageKey), { ...CONFIG, storageKey: null }, send),
    ];
    const responses = await Promise.all(ineligible);
    expect(responses.map((response) => response.status)).toStrictEqual([405, 401, 401, 401]);
    expect(send).not.toHaveBeenCalled();
  });

  it('fails closed when the key, exact model or provider response is unavailable', async () => {
    const send = vi.fn<typeof fetch>();
    await expect(checkOpenAiModel(null, send)).resolves.toBe(false);
    expect(send).not.toHaveBeenCalled();
    send.mockResolvedValueOnce(Response.json({ id: 'another-model' }));
    send.mockResolvedValueOnce(Response.json({ message: 'private error' }, { status: 403 }));
    send.mockRejectedValueOnce(new Error('private network error'));
    const outcomes = await Promise.all(
      Array.from({ length: 3 }, async () => checkOpenAiModel(CONFIG.apiKey, send)),
    );
    expect(outcomes).toStrictEqual([false, false, false]);
  });
});
