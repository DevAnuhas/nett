/**
 * The learning call through the OpenAI adapter against a fake fetch (ai/openai.ts openAiFormats):
 * the answer read back by core's exact-shape reader, every failure as the reason the person hears.
 * No network, no key: the key is a placeholder.
 */
import { describe, expect, it } from 'vitest';
import { SAMPLE_BANK_LAYOUT } from '@nett/core/formats/fixtures/statements.ts';
import { ModelCallError } from '../../../src/ai/model-call.ts';
import { OPENAI_RESPONSES_URL, openAiFormats } from '../../../src/ai/openai.ts';
import type { StatementLayoutRequest } from '../../../src/contracts-formats.ts';

const KEY = 'test-placeholder-key';
const REQUEST: StatementLayoutRequest = { container: 'csv', rows: [['Date', 'Narration', 'Debit']] };

function completedText(text: string): Record<string, unknown> {
  return {
    status: 'completed',
    model: 'gpt-6-luna',
    output: [
      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text, annotations: [] }] },
    ],
    usage: { input_tokens: 800, output_tokens: 250 },
  };
}

function fakeFetch(body: unknown, seen: { url?: string; body?: string } = {}): typeof fetch {
  return async (url, init) => {
    seen.url = url instanceof Request ? url.url : url.toString();
    seen.body = typeof init?.body === 'string' ? init.body : '';
    return Response.json(body);
  };
}

async function failureOfCall(body: unknown): Promise<ModelCallError> {
  const port = openAiFormats({ apiKey: KEY, fetch: fakeFetch(body), clock: () => 0 });
  const error: unknown = await port
    .learnStatementLayout(REQUEST, new AbortController().signal)
    .catch((error_: unknown) => error_);
  if (!(error instanceof ModelCallError)) throw new TypeError('expected a ModelCallError');
  return error;
}

describe('openAiFormats', () => {
  it('posts the masked request to the Responses API and reads the answer back exactly', async () => {
    const seen: { url?: string; body?: string } = {};
    const port = openAiFormats({
      apiKey: KEY,
      fetch: fakeFetch(completedText(JSON.stringify(SAMPLE_BANK_LAYOUT)), seen),
    });
    const answer = await port.learnStatementLayout(REQUEST, new AbortController().signal);
    expect(answer.value).toStrictEqual(SAMPLE_BANK_LAYOUT);
    expect(answer.usage).toMatchObject({ model: 'gpt-6-luna', inputTokens: 800, outputTokens: 250 });
    expect(seen.url).toBe(OPENAI_RESPONSES_URL);
    expect(seen.body).toContain(JSON.stringify(JSON.stringify(REQUEST)).slice(1, -1));
  });

  it('refuses output that is not JSON, or not the exact shape, as invalid output that still cost', async () => {
    const notJson = await failureOfCall(completedText('the date is column 0'));
    expect(notJson.failure).toMatchObject({ outcome: 'invalid_output', errorCode: 'not_json' });
    const extra = await failureOfCall(completedText(JSON.stringify({ ...SAMPLE_BANK_LAYOUT, rows: [] })));
    expect(extra.failure).toMatchObject({ outcome: 'invalid_output', errorCode: 'output_shape' });
    expect(extra.failure.usage).toMatchObject({ inputTokens: 800 });
    expect(extra.detail).toStrictEqual({ reason: 'outage' });
  });

  it('refuses a refusal', async () => {
    const refused = {
      ...completedText(''),
      output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'no' }] }],
    };
    const error = await failureOfCall(refused);
    expect(error.failure).toMatchObject({ outcome: 'invalid_output', errorCode: 'refusal' });
  });

  it('times out on an aborted signal without sending anything', async () => {
    let sent = false;
    const port = openAiFormats({
      apiKey: KEY,
      fetch: async () => {
        sent = true;
        return new Response('{}');
      },
    });
    const controller = new AbortController();
    controller.abort();
    const error: unknown = await port
      .learnStatementLayout(REQUEST, controller.signal)
      .catch((error_: unknown) => error_);
    expect(error).toBeInstanceOf(ModelCallError);
    expect(error).toMatchObject({ failure: { outcome: 'timeout', usage: null } });
    expect(sent).toBe(false);
  });
});
