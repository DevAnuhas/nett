/**
 * The OpenAI adapter behind AiModelPort (docs/ai.md §4, §5.2, §9; D-117, D-122): the Responses API
 * with a strict JSON schema (Structured Outputs), through `fetch` only, so it runs in Node and Deno
 * alike. A live port requires a key, an approved disclosure and a priced model. Otherwise the gate
 * answers `off`.
 *
 * - `store: false`: OpenAI keeps no copy of the response for later retrieval.
 * - The caller's signal bounds the call (the use-case gives it about 15 s): an abort is `timeout`.
 * - A timeout, network failure or ambiguous HTTP response can record an estimated cost;
 *   its `error_code` says the cost is an estimate (ESTIMATED).
 * - An HTTP error, a network failure, a refusal, an incomplete answer or output that does not match
 *   the schema is `outage` for the person; the log tells `invalid_output` apart (model-call.ts).
 * - Usage is reported under the configured model's name, so the price table prices it.
 *
 * Category classification uses the Decisions API. Both endpoints share request and usage handling.
 */
import type {
  AiModelPort,
  AiPorts,
  CategoryDecisionRequest,
  ExplanationOutput,
  ExplanationRequest,
  ModelAnswer,
  ModelUsage,
} from '../contracts-ai-model.ts';
import type {
  FormatModelPort,
  SmsTemplateOutput,
  SmsTemplateRequest,
  StatementLayoutOutput,
  StatementLayoutRequest,
} from '../contracts-formats.ts';
import { FORMAT_SETTINGS, formatLearningOn } from '../formats/config.ts';
import {
  decodeLayoutOutput,
  decodeSmsOutput,
  SMS_TEMPLATE_INSTRUCTIONS,
  SMS_TEMPLATE_JSON_SCHEMA,
  SMS_TEMPLATE_SCHEMA_NAME,
  STATEMENT_LAYOUT_INSTRUCTIONS,
  STATEMENT_LAYOUT_SCHEMA,
  STATEMENT_LAYOUT_SCHEMA_NAME,
} from '../formats/schema.ts';
import { decisionsBody, decodeCategoryDecision, OPENAI_DECISIONS_URL } from './category-decision.ts';
import { AI_POLICY, CATEGORY_SETTINGS, DECISION_PRICES, EXPLAIN_SETTINGS, MODEL_PRICES } from './config.ts';
import type { ExplainSettings, ModelPrices } from './config.ts';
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
    service_tier: 'default',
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

/** GPT-6 Luna's context limit. Larger reported counts cannot be usage for this request. */
const MAX_CONTEXT_TOKENS = 1_050_000;

function isTokenCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/** A completed request has input tokens, including when some of them hit the cache. */
function usageOf(
  body: Json,
  { model, maxOutputTokens }: Pick<ExplainSettings, 'model' | 'maxOutputTokens'>,
  latencyMs: number,
): ModelUsage | null {
  if (!isJson(body.usage)) return null;
  const { input_tokens: inputTokens, output_tokens: outputTokens } = body.usage;
  if (!isTokenCount(inputTokens) || inputTokens === 0 || !isTokenCount(outputTokens)) return null;
  if (outputTokens > maxOutputTokens || inputTokens + outputTokens > MAX_CONTEXT_TOKENS) return null;
  const reported = body.model;
  const providerModel =
    typeof reported === 'string' &&
    (reported === model ||
      (reported.startsWith(`${model}-`) && /^\d{4}-\d{2}-\d{2}$/u.test(reported.slice(model.length + 1))))
      ? reported
      : undefined;
  const usage = {
    model,
    inputTokens,
    outputTokens,
    latencyMs,
    ...(providerModel === undefined ? {} : { providerModel }),
  };
  const details = body.usage.input_tokens_details;
  if (!isJson(details)) return usage;
  const { cached_tokens: readTokens, cache_write_tokens: writtenTokens } = details;
  if (!isTokenCount(readTokens) || !isTokenCount(writtenTokens) || readTokens + writtenTokens > inputTokens) {
    return usage;
  }
  return { ...usage, cache: { readTokens, writtenTokens } };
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

/** DNS, socket connect and TLS verification failures raised before Node fetch can send the body. */
const NODE_PRE_SEND = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'UND_ERR_CONNECT_TIMEOUT',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'ERR_TLS_HANDSHAKE_TIMEOUT',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
]);

/** Deno reports the connection phase in the message or, on newer versions, the error's cause. */
const DENO_PRE_SEND =
  /^(?:error sending request for url \([^)]+\): )?(?:client error \(Connect\)(?::|$)|error trying to connect:|dns error:|(?:tcp )?connect error:)/u;

function failedBeforeSend(error: unknown): boolean {
  if (!(error instanceof TypeError)) return false;
  const cause: unknown = error.cause;
  const code = isJson(cause) ? cause.code : undefined;
  return (
    (typeof code === 'string' && (NODE_PRE_SEND.has(code) || code.startsWith('CERT_'))) ||
    DENO_PRE_SEND.test(error.message) ||
    (cause instanceof Error && DENO_PRE_SEND.test(cause.message))
  );
}

/** A successful HTTP response with invalid data can still have been billed. */
function invalidWithEstimate(code: string, estimate: () => ModelUsage): never {
  return fail({ outcome: 'invalid_output', errorCode: `${code}_estimated_cost`, usage: estimate() });
}

/** The error codes of a call whose cost is an estimate, not OpenAI's own count (`ai_calls.error_code`). */
export const ESTIMATED = { timeout: 'timeout_estimated_cost', network: 'network_estimated_cost' } as const;

/** Characters per input token assumed for an estimate: few, so the estimate errs high (scripts other than Latin take more tokens). */
const BYTES_PER_TOKEN = 3;

/**
 * What a call that was sent but never answered may have cost, pessimistically: its input as the
 * request's size in bytes over BYTES_PER_TOKEN, and every output token it was allowed.
 */
export function estimatedUsage(
  sent: string,
  at: { settings: Pick<ExplainSettings, 'model' | 'maxOutputTokens'>; latencyMs: number },
): ModelUsage {
  return {
    model: at.settings.model,
    inputTokens: Math.ceil(new TextEncoder().encode(sent).length / BYTES_PER_TOKEN),
    outputTokens: at.settings.maxOutputTokens,
    latencyMs: at.latencyMs,
  };
}

interface OpenAiRequest<T> {
  url: string;
  settings: Pick<ExplainSettings, 'model' | 'maxOutputTokens'>;
  body: Json;
  decode: (body: Json, usage: ModelUsage, estimate: () => ModelUsage) => T;
}

async function send<T>(
  options: OpenAiOptions,
  request: OpenAiRequest<T>,
  signal: AbortSignal,
): Promise<ModelAnswer<T>> {
  const { settings } = request;
  const clock = options.clock ?? Date.now;
  const doFetch = options.fetch ?? fetch;
  const started = clock();
  const sent = JSON.stringify(request.body);
  // Aborted before anything was sent: nothing was billed.
  if (signal.aborted) return fail({ outcome: 'timeout', errorCode: 'timeout', usage: null });
  const estimate = (): ModelUsage => estimatedUsage(sent, { settings, latencyMs: clock() - started });
  let receivedHeaders = false;
  try {
    const response = await doFetch(request.url, {
      method: 'POST',
      redirect: 'error',
      headers: { authorization: `Bearer ${options.apiKey}`, 'content-type': 'application/json' },
      body: sent,
      signal,
    });
    receivedHeaders = true;
    if (!response.ok) {
      // Drain the body so the connection is released; its words are never logged.
      await response.body?.cancel().catch(() => null);
      const { status } = response;
      const uncertain = status >= 500 || status === 408 || status === 499;
      return fail({
        outcome: 'outage',
        errorCode: `http_${status}${uncertain ? '_estimated_cost' : ''}`,
        usage: uncertain ? estimate() : null,
      });
    }
    const body: unknown = await response.json();
    if (!isJson(body)) return invalidWithEstimate('body_not_object', estimate);
    const usage = usageOf(body, settings, clock() - started);
    if (usage === null) return invalidWithEstimate('invalid_usage', estimate);
    return { value: request.decode(body, usage, estimate), usage };
  } catch (error) {
    if (error instanceof ModelCallError) throw error;
    if (!receivedHeaders && failedBeforeSend(error)) {
      fail({ outcome: 'outage', errorCode: 'network', usage: null });
    }
    // A lost answer may still be billed unless fetch can show the request never went out.
    if (isAbort(error, signal)) fail({ outcome: 'timeout', errorCode: ESTIMATED.timeout, usage: estimate() });
    if (receivedHeaders && error instanceof SyntaxError) return invalidWithEstimate('not_json', estimate);
    return fail({ outcome: 'outage', errorCode: ESTIMATED.network, usage: estimate() });
  }
}

function explanation(
  request: ExplanationRequest,
  settings: OpenAiRequest<ExplanationOutput>['settings'],
): OpenAiRequest<ExplanationOutput> {
  return {
    url: OPENAI_RESPONSES_URL,
    settings,
    body: responsesBody(request, settings),
    decode(body, usage, estimate) {
      if (usage.outputTokens === 0) return invalidWithEstimate('invalid_usage', estimate);
      const text = outputText(body, usage);
      return parseOutput(text, usage);
    },
  };
}

/** The learning call's body (D-131): its instructions, the masked request, the strict schema. */
export function statementLayoutBody(
  request: StatementLayoutRequest,
  settings: Pick<ExplainSettings, 'model' | 'maxOutputTokens'> = FORMAT_SETTINGS,
): Json {
  return {
    model: settings.model,
    store: false,
    service_tier: 'default',
    instructions: STATEMENT_LAYOUT_INSTRUCTIONS,
    input: [{ role: 'user', content: [{ type: 'input_text', text: JSON.stringify(request) }] }],
    text: {
      format: {
        type: 'json_schema',
        name: STATEMENT_LAYOUT_SCHEMA_NAME,
        strict: true,
        schema: STATEMENT_LAYOUT_SCHEMA,
      },
    },
    max_output_tokens: settings.maxOutputTokens,
  };
}

function decodeLayout(text: string, usage: ModelUsage): StatementLayoutOutput {
  const parsed = parseJson(text);
  if (!parsed.ok) return fail({ outcome: 'invalid_output', errorCode: 'not_json', usage });
  try {
    return decodeLayoutOutput(parsed.value);
  } catch {
    return fail({ outcome: 'invalid_output', errorCode: 'output_shape', usage });
  }
}

function statementLayout(request: StatementLayoutRequest): OpenAiRequest<StatementLayoutOutput> {
  return {
    url: OPENAI_RESPONSES_URL,
    settings: FORMAT_SETTINGS,
    body: statementLayoutBody(request),
    decode(body, usage, estimate) {
      if (usage.outputTokens === 0) return invalidWithEstimate('invalid_usage', estimate);
      return decodeLayout(outputText(body, usage), usage);
    },
  };
}

/** The SMS wording call's body: its instructions, the masked message, the strict schema. */
export function smsTemplateBody(request: SmsTemplateRequest): Json {
  return {
    model: FORMAT_SETTINGS.model,
    store: false,
    service_tier: 'default',
    instructions: SMS_TEMPLATE_INSTRUCTIONS,
    input: [{ role: 'user', content: [{ type: 'input_text', text: JSON.stringify(request) }] }],
    text: {
      format: {
        type: 'json_schema',
        name: SMS_TEMPLATE_SCHEMA_NAME,
        strict: true,
        schema: SMS_TEMPLATE_JSON_SCHEMA,
      },
    },
    max_output_tokens: FORMAT_SETTINGS.maxOutputTokens,
  };
}

function smsTemplate(request: SmsTemplateRequest): OpenAiRequest<SmsTemplateOutput> {
  return {
    url: OPENAI_RESPONSES_URL,
    settings: FORMAT_SETTINGS,
    body: smsTemplateBody(request),
    decode(body, usage, estimate) {
      if (usage.outputTokens === 0) return invalidWithEstimate('invalid_usage', estimate);
      const parsed = parseJson(outputText(body, usage));
      if (!parsed.ok) return fail({ outcome: 'invalid_output', errorCode: 'not_json', usage });
      try {
        return decodeSmsOutput(parsed.value);
      } catch {
        return fail({ outcome: 'invalid_output', errorCode: 'output_shape', usage });
      }
    },
  };
}

/** The learning port (D-131). Only `openAiPorts` hands it out, and only while learning is on. */
export function openAiFormats(options: OpenAiOptions): FormatModelPort {
  return {
    learnStatementLayout: async (request, signal) => send(options, statementLayout(request), signal),
    learnSmsTemplate: async (request, signal) => send(options, smsTemplate(request), signal),
  };
}

/** The adapter as the port. */
export function openAiModel(options: OpenAiOptions): AiModelPort {
  return {
    decideCategory: async (request: CategoryDecisionRequest, signal) =>
      send(
        options,
        {
          url: OPENAI_DECISIONS_URL,
          settings: CATEGORY_SETTINGS,
          body: decisionsBody(request, CATEGORY_SETTINGS.model),
          decode: (body, usage) => decodeCategoryDecision(body, request, usage),
        },
        signal,
      ),
    readExplanation: async (request, signal) =>
      send(options, explanation(request, options.settings ?? EXPLAIN_SETTINGS), signal),
  };
}

export function liveModelAllowed(model: string, disclosureApproved: boolean, prices: ModelPrices): boolean {
  return disclosureApproved && prices.verified && Object.hasOwn(prices.perMillion, model);
}

/** The runtime gives the use-cases no live model port until spend and disclosure are approved. */
export function openAiPorts(
  apiKey: string | null,
  options: Omit<OpenAiOptions, 'apiKey'> = {},
): AiPorts | null {
  const { model } = options.settings ?? EXPLAIN_SETTINGS;
  if (!AI_POLICY.liveInferenceAuthorized) return null;
  if (!liveModelAllowed(model, AI_POLICY.disclosureApproved, MODEL_PRICES)) return null;
  if (!liveModelAllowed(CATEGORY_SETTINGS.model, AI_POLICY.disclosureApproved, DECISION_PRICES)) return null;
  if (apiKey === null || apiKey.trim() === '') return null;
  const live = { ...options, apiKey: apiKey.trim() };
  // Learning formats sends statement and message text: never while its disclosure is unapproved.
  return formatLearningOn()
    ? { model: openAiModel(live), formats: openAiFormats(live) }
    : { model: openAiModel(live) };
}
