/**
 * The OpenAI adapter behind AiModelPort (docs/ai.md §4, §5.2, §9; D-117, D-122): the Responses API
 * with a strict JSON schema (Structured Outputs), through `fetch` only, so it runs in Node and Deno
 * alike. The key comes from each runtime's env module (ARCHITECTURE.md §8.7); with none there are no
 * ports (`openAiPorts(null)`), and the gate answers `off`.
 *
 * - `store: false`: OpenAI keeps no copy of the response for later retrieval.
 * - The caller's signal bounds the call (the use-case gives it about 15 s): an abort is `timeout`.
 * - An HTTP error, a network failure, a refusal, an incomplete answer or output that does not match
 *   the schema is `outage` for the person; the log tells `invalid_output` apart (model-call.ts).
 * - Usage is reported under the configured model's name, so the price table prices it.
 *
 * The category call (Decisions API) is phase B3's: `decideCategory` refuses loudly until then, and
 * nothing in B2 calls it.
 */
import type {
  AiModelPort,
  AiPorts,
  ExplanationOutput,
  ExplanationRequest,
  ModelAnswer,
  ModelUsage,
} from '../contracts-ai-model.ts';
import { NettError } from '../errors.ts';
import { EXPLAIN_SETTINGS } from './config.ts';
import type { ExplainSettings } from './config.ts';
import {
  decodeExplanationOutput,
  EXPLANATION_SCHEMA,
  EXPLANATION_SCHEMA_NAME,
  MalformedOutputError,
} from './explain-schema.ts';
import { EXPLAIN_INSTRUCTIONS } from './explain-prompt.ts';
import { ModelCallError } from './model-call.ts';
import type { ModelFailure } from './model-call.ts';

export const OPENAI_RESPONSES_URL = 'https://api.openai.com/v1/responses';

export interface OpenAiOptions {
  apiKey: string;
  /** Injected in tests; the runtime's global fetch otherwise. */
  fetch?: typeof fetch;
  /** Injected in tests; the clock for the call's latency. */
  clock?: () => number;
  settings?: Pick<ExplainSettings, 'model' | 'maxOutputTokens'>;
}

type Json = Record<string, unknown>;

function isJson(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asList(value: unknown): unknown[] {
  return Array.isArray(value) ? value.map((v: unknown) => v) : [];
}

function fail(failure: ModelFailure): never {
  throw new ModelCallError(failure);
}

/** The request body: the instructions, the request as one JSON message, and the strict schema. */
export function responsesBody(
  request: ExplanationRequest,
  settings: Pick<ExplainSettings, 'model' | 'maxOutputTokens'> = EXPLAIN_SETTINGS,
): Json {
  return {
    model: settings.model,
    store: false,
    instructions: EXPLAIN_INSTRUCTIONS,
    input: [{ role: 'user', content: [{ type: 'input_text', text: JSON.stringify(request) }] }],
    text: {
      format: {
        type: 'json_schema',
        name: EXPLANATION_SCHEMA_NAME,
        strict: true,
        schema: EXPLANATION_SCHEMA,
      },
    },
    max_output_tokens: settings.maxOutputTokens,
  };
}

function tokens(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

/** What the call used, read from `usage` (absent counts as nothing used). */
export function usageOf(body: Json, model: string, latencyMs: number): ModelUsage {
  const usage = isJson(body.usage) ? body.usage : {};
  return {
    model,
    inputTokens: tokens(usage.input_tokens),
    outputTokens: tokens(usage.output_tokens),
    latencyMs,
  };
}

/** The one output_text of a completed response, or the failure that stands for it. */
function outputText(body: Json, usage: ModelUsage): string {
  const invalid = (errorCode: string): never => fail({ outcome: 'invalid_output', errorCode, usage });
  if (body.status === 'incomplete') return invalid('incomplete');
  if (body.status !== 'completed') return invalid('not_completed');
  const parts = asList(body.output)
    .filter((item): item is Json => isJson(item) && item.type === 'message')
    .flatMap((item) => asList(item.content))
    .filter((part): part is Json => isJson(part));
  if (parts.some((part) => part.type === 'refusal')) return invalid('refusal');
  const texts = parts.filter((part) => part.type === 'output_text').map((part) => part.text);
  const [text] = texts;
  if (texts.length !== 1 || typeof text !== 'string') return invalid('no_output_text');
  return text;
}

function parseJson(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
}

function parseOutput(text: string, usage: ModelUsage): ExplanationOutput {
  const parsed = parseJson(text);
  if (!parsed.ok) return fail({ outcome: 'invalid_output', errorCode: 'not_json', usage });
  const { value } = parsed;
  try {
    return decodeExplanationOutput(value);
  } catch (error) {
    if (error instanceof MalformedOutputError) {
      return fail({ outcome: 'invalid_output', errorCode: error.code.slice(0, 80), usage });
    }
    throw error;
  }
}

function isAbort(error: unknown, signal: AbortSignal): boolean {
  return (
    signal.aborted ||
    (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError'))
  );
}

/** The response body as an object (a body that is not JSON throws SyntaxError: `not_json`). */
async function readJson(response: Response, usageAt: (body: Json) => ModelUsage): Promise<Json> {
  const body: unknown = await response.json();
  if (!isJson(body)) {
    return fail({ outcome: 'invalid_output', errorCode: 'body_not_object', usage: usageAt({}) });
  }
  return body;
}

/** The explanation call itself. */
async function readExplanation(
  options: OpenAiOptions,
  request: ExplanationRequest,
  signal: AbortSignal,
): Promise<ModelAnswer<ExplanationOutput>> {
  const settings = options.settings ?? EXPLAIN_SETTINGS;
  const clock = options.clock ?? Date.now;
  const doFetch = options.fetch ?? fetch;
  const started = clock();
  const usageAt = (body: Json): ModelUsage => usageOf(body, settings.model, clock() - started);
  try {
    const response = await doFetch(OPENAI_RESPONSES_URL, {
      method: 'POST',
      headers: { authorization: `Bearer ${options.apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify(responsesBody(request, settings)),
      signal,
    });
    if (!response.ok) {
      // Drain the body so the connection is released; its words are never logged.
      await response.body?.cancel().catch(() => null);
      return fail({ outcome: 'outage', errorCode: `http_${response.status}`, usage: null });
    }
    const body = await readJson(response, usageAt);
    const usage = usageAt(body);
    return { value: parseOutput(outputText(body, usage), usage), usage };
  } catch (error) {
    if (error instanceof ModelCallError) throw error;
    if (isAbort(error, signal)) fail({ outcome: 'timeout', errorCode: 'timeout', usage: null });
    if (error instanceof SyntaxError) fail({ outcome: 'invalid_output', errorCode: 'not_json', usage: null });
    return fail({ outcome: 'outage', errorCode: 'network', usage: null });
  }
}

/** The adapter as the port. */
export function openAiModel(options: OpenAiOptions): AiModelPort {
  return {
    decideCategory: async () => {
      throw new NettError('not_implemented', 'the category call is phase B3 and has no caller yet');
    },
    readExplanation: async (request, signal) => readExplanation(options, request, signal),
  };
}

/** The ports a runtime passes to the AI use-cases: none without a key (the gate then says `off`). */
export function openAiPorts(
  apiKey: string | null,
  options: Omit<OpenAiOptions, 'apiKey'> = {},
): AiPorts | null {
  if (apiKey === null || apiKey.trim() === '') return null;
  return { model: openAiModel({ ...options, apiKey: apiKey.trim() }) };
}
