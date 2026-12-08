/**
 * The OpenAI adapter against a fake fetch (ai/openai.ts; docs/ai.md §5.2, §9): the request's shape
 * and its strict schema, every failure as the reason the person hears and the outcome the log keeps
 * (timeout, outage, invalid_output), and usage priced by the versioned tables. No network, no key: the key here is a placeholder.
 */
import { describe, expect, it } from 'vitest';
import { DECISION_PRICES, EXPLAIN_SETTINGS, MODEL_PRICES } from '../../../src/ai/config.ts';
import { OPENAI_DECISIONS_URL } from '../../../src/ai/category-decision.ts';
import { categoryPlan, categorySubject } from '../../../src/ai/category-policy.ts';
import { decodeExplanationOutput, EXPLANATION_SCHEMA } from '../../../src/ai/explain-schema.ts';
import { callCost, failureOf, ModelCallError } from '../../../src/ai/model-call.ts';
import { EXPLAIN_INSTRUCTIONS } from '../../../src/ai/explain-prompt.ts';
import {
  ESTIMATED,
  liveModelAllowed,
  OPENAI_RESPONSES_URL,
  openAiModel,
  openAiPorts,
} from '../../../src/ai/openai.ts';
import type { ExplanationOutput, ExplanationRequest } from '../../../src/contracts-ai-model.ts';
import { aiUnavailable, aiUnavailableReason } from '../../../src/errors.ts';

const KEY = 'test-placeholder-key';

function sampleRequest(): ExplanationRequest {
  return {
    explanation: 'Ama paid me back',
    followUps: [],
    payment: { ref: 't1', descriptor: 'SAMPLE HOSTING', amount: '-2000.00', date: '2026-11-28' },
    candidates: [{ ref: 't2', descriptor: 'CEFT AMA', amount: '1000.00', date: '2026-11-27' }],
    people: [{ ref: 'p1', name: 'Ama' }],
    categories: [{ ref: 'c1', name: 'Subscriptions', description: null }],
    facts: [],
    country: 'LK',
    currency: 'LKR',
  };
}

function sampleOutput(): ExplanationOutput {
  return {
    understood: true,
    category: 'c1',
    my_share: '1000.00',
    shares: [
      {
        person: 'p1',
        amount: '1000.00',
        relation: 'already_paid',
        settled_by_transaction_id: 't2',
        settled_in_cash: false,
      },
    ],
    link_transaction_ids: ['t2'],
    new_cash_entries: [],
    remember: null,
    follow_up_question: null,
  };
}

const SAMPLE_USAGE = { input_tokens: 1200, output_tokens: 300 };

/** A completed response whose one output_text is `text` (the model's JSON, or anything). */
function completedText(text: string): Record<string, unknown> {
  return {
    id: 'resp_sample',
    object: 'response',
    status: 'completed',
    output: [
      { type: 'reasoning', id: 'rs_sample', summary: [] },
      {
        type: 'message',
        role: 'assistant',
        content: [{ type: 'output_text', text, annotations: [] }],
      },
    ],
    usage: SAMPLE_USAGE,
  };
}

function completed(output: unknown): Record<string, unknown> {
  return completedText(JSON.stringify(output));
}

function urlOf(input: string | URL | Request): string {
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
}

function bodyText(init: RequestInit | undefined): string {
  return typeof init?.body === 'string' ? init.body : '';
}

interface Seen {
  url: string;
  init: RequestInit;
}

function fakeFetch(respond: (seen: Seen) => Promise<Response>): { fetch: typeof fetch; seen: Seen[] } {
  const seen: Seen[] = [];
  const fn: typeof fetch = async (input, init) => {
    const call = { url: urlOf(input), init: init ?? {} };
    seen.push(call);
    return respond(call);
  };
  return { fetch: fn, seen };
}

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status });
}

/** A fetch that aborts the call's signal, then fails as fetch does when its signal aborts. */
function abortingFetch(controller: AbortController): (seen: Seen) => Promise<Response> {
  return async () => {
    const reason = new DOMException('timed out', 'TimeoutError');
    controller.abort(reason);
    throw reason;
  };
}

function model(respond: (seen: Seen) => Promise<Response>) {
  const fake = fakeFetch(respond);
  let now = 1000;
  return {
    port: openAiModel({ apiKey: KEY, fetch: fake.fetch, clock: () => (now += 250) }),
    seen: fake.seen,
  };
}

async function failure(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ModelCallError) {
      return { reason: aiUnavailableReason(error), failure: error.failure, detail: error.detail };
    }
    throw error;
  }
  throw new TypeError('expected the call to fail');
}

async function sentBody(): Promise<unknown> {
  const { port, seen } = model(async () => json(completed(sampleOutput())));
  await port.readExplanation(sampleRequest(), new AbortController().signal);
  return JSON.parse(bodyText(seen[0]?.init));
}

describe('the request', () => {
  it.each([
    ['gpt-6-luna-2026-12-01', 'gpt-6-luna-2026-12-01'],
    ['unrelated response field', undefined],
  ])('keeps only recognized provider model metadata from %s', async (reported, expected) => {
    const { port } = model(async () => json({ ...completed(sampleOutput()), model: reported }));
    const { usage } = await port.readExplanation(sampleRequest(), new AbortController().signal);
    expect([usage.model, usage.providerModel]).toStrictEqual([EXPLAIN_SETTINGS.model, expected]);
  });

  it('posts once to the Responses API with the key as a bearer token', async () => {
    const { port, seen } = model(async () => json(completed(sampleOutput())));
    await port.readExplanation(sampleRequest(), new AbortController().signal);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.url).toBe(OPENAI_RESPONSES_URL);
    expect(seen[0]?.init.method).toBe('POST');
    expect(seen[0]?.init.redirect).toBe('error');
    expect(new Headers(seen[0]?.init.headers).get('authorization')).toBe(`Bearer ${KEY}`);
  });

  it('sends the model, no storing, the instructions, one JSON message and the strict schema', async () => {
    const body = await sentBody();
    expect(body).toMatchObject({
      model: EXPLAIN_SETTINGS.model,
      store: false,
      max_output_tokens: EXPLAIN_SETTINGS.maxOutputTokens,
      text: { format: { type: 'json_schema', strict: true, schema: EXPLANATION_SCHEMA } },
      input: [{ role: 'user', content: [{ type: 'input_text', text: JSON.stringify(sampleRequest()) }] }],
    });
    expect(body).toHaveProperty('instructions', EXPLAIN_INSTRUCTIONS);
  });

  it('passes the caller’s signal to fetch', async () => {
    const controller = new AbortController();
    const { port, seen } = model(async () => json(completed(sampleOutput())));
    await port.readExplanation(sampleRequest(), controller.signal);
    expect(seen[0]?.init.signal).toBe(controller.signal);
  });
});

function isNode(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function propertyNames(o: Record<string, unknown>): string[] {
  return isNode(o.properties) ? Object.keys(o.properties) : [];
}

/** Every object in a schema, nested ones included. */
function objects(schema: unknown): Record<string, unknown>[] {
  if (!isNode(schema)) return [];
  const node = schema;
  const children = Object.values(node).flatMap((v) =>
    Array.isArray(v) ? v.flatMap((x) => objects(x)) : objects(v),
  );
  return node.type === 'object' ? [node, ...children] : children;
}

describe('the strict schema', () => {
  it('lists every property as required and allows no other, at every level (strict mode’s rules)', () => {
    const all = objects(EXPLANATION_SCHEMA);
    expect(all.length).toBeGreaterThanOrEqual(4);
    expect(all.every((o) => o.additionalProperties === false)).toBe(true);
    expect(all.map((o) => o.required)).toStrictEqual(all.map((o) => propertyNames(o)));
  });

  it('decodes a valid answer exactly, and refuses anything the schema would not allow', () => {
    expect(decodeExplanationOutput(sampleOutput())).toStrictEqual(sampleOutput());
    const bad: unknown[] = [
      { ...sampleOutput(), extra: 1 },
      { ...sampleOutput(), my_share: 1000 },
      { ...sampleOutput(), my_share: '-1000.00' },
      { ...sampleOutput(), category: 3 },
      { ...sampleOutput(), shares: [{ ...sampleOutput().shares[0], relation: 'loan' }] },
      { ...sampleOutput(), remember: { fact: 'x', merchant: null, people: [], split_method: 'thirds' } },
      { ...sampleOutput(), shares: Array.from({ length: 13 }, () => sampleOutput().shares[0]) },
      (({ follow_up_question: _f, ...rest }) => rest)(sampleOutput()),
      null,
      [],
    ];
    for (const value of bad) expect(() => decodeExplanationOutput(value)).toThrow(/malformed model output/u);
  });
});

describe('the answer', () => {
  it('returns the decoded output and the usage under the configured model', async () => {
    const { port } = model(async () => json(completed(sampleOutput())));
    const answer = await port.readExplanation(sampleRequest(), new AbortController().signal);
    expect(answer.value).toStrictEqual(sampleOutput());
    expect(answer.usage).toStrictEqual({
      model: EXPLAIN_SETTINGS.model,
      inputTokens: 1200,
      outputTokens: 300,
      latencyMs: 250,
    });
  });

  it('prices usage by the versioned table, rounding up', () => {
    const price = MODEL_PRICES.perMillion[EXPLAIN_SETTINGS.model];
    expect(price).toBeDefined();
    const usage = {
      model: EXPLAIN_SETTINGS.model,
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
      latencyMs: 1,
    };
    expect(callCost(usage)).toBe(price!.cacheWrite * 2 + (price!.output * 3) / 2);
    expect(
      callCost({
        ...usage,
        inputTokens: 2000,
        outputTokens: 100,
        cache: { readTokens: 800, writtenTokens: 200 },
      }),
    ).toBe(183);
    expect(callCost({ ...usage, inputTokens: 1, outputTokens: 0 })).toBe(
      Math.ceil(price!.cacheWrite / 1_000_000),
    );
    expect([callCost({ ...usage, inputTokens: 0, outputTokens: 0 }), callCost(null)]).toStrictEqual([0, 0]);
  });
});

describe('failures', () => {
  it('a call aborted after it was sent is timeout, with a pessimistic cost estimate', async () => {
    const controller = new AbortController();
    const { port, seen } = model(abortingFetch(controller));
    const f = await failure(port.readExplanation(sampleRequest(), controller.signal));
    const sentBytes = new TextEncoder().encode(bodyText(seen[0]?.init)).length;
    expect([f.reason, f.detail]).toStrictEqual(['timeout', { reason: 'timeout' }]);
    expect(f.failure).toStrictEqual({
      outcome: 'timeout',
      errorCode: ESTIMATED.timeout,
      usage: {
        model: EXPLAIN_SETTINGS.model,
        inputTokens: Math.ceil(sentBytes / 3),
        outputTokens: EXPLAIN_SETTINGS.maxOutputTokens,
        latencyMs: 250,
      },
    });
    expect(callCost(f.failure.usage)).toBeGreaterThan(0);
  });

  it('a call aborted before anything was sent costs nothing', async () => {
    const controller = new AbortController();
    controller.abort();
    const { port, seen } = model(async () => json(completed(sampleOutput())));
    const f = await failure(port.readExplanation(sampleRequest(), controller.signal));
    expect([seen.length, f.failure]).toStrictEqual([
      0,
      { outcome: 'timeout', errorCode: 'timeout', usage: null },
    ]);
  });

  it.each([429, 401, 400])('a rejected request with status %i has no estimated usage', async (status) => {
    const { port } = model(async () => json({ error: { message: 'sample words never logged' } }, status));
    const f = await failure(port.readExplanation(sampleRequest(), new AbortController().signal));
    expect(f.reason).toBe('outage');
    expect(f.failure).toStrictEqual({ outcome: 'outage', errorCode: `http_${status}`, usage: null });
  });

  it.each([408, 499, 500, 502, 503, 504])(
    'an ambiguous HTTP %i retains its reservation ceiling',
    async (status) => {
      const { port } = model(async () => json({ error: { message: 'sample words never logged' } }, status));
      const f = await failure(port.readExplanation(sampleRequest(), new AbortController().signal));
      expect(f.failure).toMatchObject({ outcome: 'outage', errorCode: `http_${status}_estimated_cost` });
      expect(callCost(f.failure.usage)).toBeGreaterThan(0);
    },
  );

  it('a network failure is outage, with a pessimistic cost estimate', async () => {
    const { port } = model(async () => {
      throw new TypeError('fetch failed');
    });
    const f = await failure(port.readExplanation(sampleRequest(), new AbortController().signal));
    expect(f.failure).toMatchObject({ outcome: 'outage', errorCode: ESTIMATED.network });
    expect(f.failure.usage?.outputTokens).toBe(EXPLAIN_SETTINGS.maxOutputTokens);
  });

  it.each([
    'ECONNREFUSED',
    'ENOTFOUND',
    'EAI_AGAIN',
    'UND_ERR_CONNECT_TIMEOUT',
    'CERT_HAS_EXPIRED',
    'DEPTH_ZERO_SELF_SIGNED_CERT',
  ])('a Node fetch failure before sending (%s) costs nothing', async (code) => {
    const { port } = model(async () => {
      throw new TypeError('fetch failed', { cause: Object.assign(new Error('failed to connect'), { code }) });
    });
    const f = await failure(port.readExplanation(sampleRequest(), new AbortController().signal));
    expect(f.failure).toStrictEqual({ outcome: 'outage', errorCode: 'network', usage: null });
  });

  it.each([
    new TypeError(
      `error sending request for url (${OPENAI_RESPONSES_URL}): client error (Connect): dns error: lookup failed`,
    ),
    new TypeError('fetch failed', {
      cause: new Error(
        `error sending request for url (${OPENAI_RESPONSES_URL}): client error (Connect): tcp connect error: Connection refused`,
      ),
    }),
  ])('a Deno fetch failure before sending (%s) costs nothing', async (fetchFailure) => {
    const { port } = model(async () => {
      throw fetchFailure;
    });
    const f = await failure(port.readExplanation(sampleRequest(), new AbortController().signal));
    expect(f.failure).toStrictEqual({ outcome: 'outage', errorCode: 'network', usage: null });
  });

  it('a failure while reading the response still estimates the cost', async () => {
    const { port } = model(
      async () =>
        new Response(
          new ReadableStream({
            start(stream) {
              stream.error(
                new TypeError('fetch failed', {
                  cause: Object.assign(new Error('connection closed'), { code: 'ECONNREFUSED' }),
                }),
              );
            },
          }),
        ),
    );
    const f = await failure(port.readExplanation(sampleRequest(), new AbortController().signal));
    expect(f.failure).toMatchObject({ outcome: 'outage', errorCode: ESTIMATED.network });
    expect(callCost(f.failure.usage)).toBeGreaterThan(0);
  });

  it.each([
    [
      'refusal',
      {
        ...completed(sampleOutput()),
        output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'no' }] }],
      },
    ],
    [
      'incomplete',
      {
        ...completed(sampleOutput()),
        status: 'incomplete',
        incomplete_details: { reason: 'max_output_tokens' },
      },
    ],
    ['not_completed', { ...completed(sampleOutput()), status: 'failed' }],
    ['no_output_text', { ...completed(sampleOutput()), output: [] }],
    ['not_json', completedText('{oops')],
    ['output_keys', completed({ ...sampleOutput(), extra: true })],
  ])(
    'malformed output (%s) is outage for the person and invalid_output for the log, with usage',
    async (code, body) => {
      const { port } = model(async () => json(body));
      const f = await failure(port.readExplanation(sampleRequest(), new AbortController().signal));
      expect(f.reason).toBe('outage');
      expect(f.failure).toMatchObject({ outcome: 'invalid_output', errorCode: code });
      expect(f.failure.usage).toMatchObject({ inputTokens: 1200, outputTokens: 300 });
    },
  );

  it.each([
    ['not_json_estimated_cost', '{"status":"completed"'],
    ['body_not_object_estimated_cost', '1'],
    ['invalid_usage_estimated_cost', JSON.stringify({ ...completed(sampleOutput()), usage: undefined })],
    [
      'invalid_usage_estimated_cost',
      JSON.stringify({ ...completed(sampleOutput()), usage: { input_tokens: 0, output_tokens: 0 } }),
    ],
    [
      'invalid_usage_estimated_cost',
      JSON.stringify({ ...completed(sampleOutput()), usage: { input_tokens: 100, output_tokens: -1 } }),
    ],
    ...[0, EXPLAIN_SETTINGS.maxOutputTokens + 1, 10_000_001].map(
      (outputTokens) =>
        [
          'invalid_usage_estimated_cost',
          JSON.stringify({
            ...completed(sampleOutput()),
            usage: { input_tokens: 100, output_tokens: outputTokens },
          }),
        ] as const,
    ),
    [
      'invalid_usage_estimated_cost',
      JSON.stringify({ ...completed(sampleOutput()), usage: { input_tokens: 1_050_001, output_tokens: 5 } }),
    ],
    [
      'invalid_usage_estimated_cost',
      JSON.stringify({
        ...completed(sampleOutput()),
        usage: { input_tokens: 1_048_001, output_tokens: 2000 },
      }),
    ],
    [
      'invalid_usage_estimated_cost',
      JSON.stringify({
        ...completed(sampleOutput()),
        output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'sample refusal' }] }],
        usage: { input_tokens: 100, output_tokens: 0 },
      }),
    ],
  ] as const)('an HTTP 200 with unusable usage (%s) estimates cost', async (code, body) => {
    const { port } = model(async () => new Response(body, { status: 200 }));
    const f = await failure(port.readExplanation(sampleRequest(), new AbortController().signal));
    expect(f.failure).toMatchObject({ outcome: 'invalid_output', errorCode: code });
    expect(f.failure.usage?.outputTokens).toBe(EXPLAIN_SETTINGS.maxOutputTokens);
    expect(callCost(f.failure.usage)).toBeGreaterThan(0);
  });

  it('reads any other port rejection as the outcome the log keeps', () => {
    expect(failureOf(aiUnavailable('timeout')).failure.outcome).toBe('timeout');
    expect(failureOf(aiUnavailable('outage')).failure).toStrictEqual({
      outcome: 'outage',
      errorCode: 'outage',
      usage: null,
    });
    const unknown = failureOf(new TypeError('a bug'));
    expect(unknown.failure.errorCode).toBe('port_error');
    expect(aiUnavailableReason(unknown.error)).toBe('outage');
  });
});

describe('the category call and the ports', () => {
  it('sends only scrubbed category context to Decisions and prices its token usage', async () => {
    const subject = categorySubject({
      descriptor: 'SAMPLE CAFE A/C*567',
      currency: 'LKR',
      direction: 'out',
      ownerName: 'Sample Owner',
      categories: [
        { id: 'private-cafe-id', name: 'Food' },
        { id: 'private-home-id', name: 'Sample Owner A/C 1234' },
      ],
    });
    const { port, seen } = model(async () =>
      json({
        model: 'gpt-6-luna',
        answers: [
          { name: 'needs_owner', type: 'predicate', probability: 0.49 },
          { name: 'business_known', type: 'predicate', probability: 0.6 },
          {
            name: 'category',
            type: 'choice',
            choice: 'c1',
            probabilities: [
              { value: 'c1', probability: 0.8 },
              { value: 'c2', probability: 0.2 },
            ],
          },
        ],
        usage: {
          input_tokens: 2000,
          output_tokens: 0,
          input_tokens_details: { cached_tokens: 800, cache_write_tokens: 200 },
        },
      }),
    );
    const decision = await port.decideCategory(subject.request, new AbortController().signal);
    const sent = bodyText(seen[0]?.init);
    expect([seen[0]?.url, /private-|Owner|1234|567/u.test(sent)]).toStrictEqual([
      OPENAI_DECISIONS_URL,
      false,
    ]);
    expect(JSON.parse(sent)).toMatchObject({
      model: 'gpt-6-luna',
      input: JSON.stringify({ descriptor: '# CAFE A/C #', direction: 'out', country: 'LK', currency: 'LKR' }),
      questions: [
        { name: 'needs_owner', type: 'predicate' },
        { name: 'business_known', type: 'predicate' },
        {
          name: 'category',
          type: 'choice',
          choices: [
            { value: 'c1', description: 'Food' },
            { value: 'c2', description: '# A/C #' },
          ],
        },
      ],
    });
    expect(callCost(decision.usage, DECISION_PRICES)).toBe(133);
    expect(categoryPlan(decision.value, subject.categoryIds, null)).toStrictEqual({
      categoryId: 'private-cafe-id',
      scoreBps: 8000,
      autoFile: true,
    });
    expect([
      categoryPlan({ ...decision.value, needsOwnerBps: 5000 }, subject.categoryIds, null)?.autoFile,
      categoryPlan({ ...decision.value, businessKnownBps: 5999 }, subject.categoryIds, null)?.autoFile,
      categoryPlan(decision.value, subject.categoryIds, { type: 'categorize', categoryId: 'private-home-id' })
        ?.autoFile,
    ]).toStrictEqual([false, false, false]);
  });

  it('keeps a malformed Decisions answer out of the ledger and accounts for the request', async () => {
    const { port } = model(async () =>
      json({
        answers: [{ name: 'needs_owner', type: 'refusal' }],
        usage: { input_tokens: 2000, output_tokens: 0 },
      }),
    );
    const malformed = await failure(
      port.decideCategory(
        { descriptor: 'SAMPLE', direction: 'out', country: 'LK', currency: 'LKR', categories: [] },
        new AbortController().signal,
      ),
    );
    expect(malformed.failure.errorCode).toBe('invalid_decision');
    expect(callCost(malformed.failure.usage, DECISION_PRICES)).toBe(250);
  });

  it('requires a configured key for the authorized model ports', () => {
    expect(openAiPorts(null)).toBeNull();
    expect(openAiPorts('   ')).toBeNull();
    expect(openAiPorts(KEY)).not.toBeNull();
  });

  it('requires an approved disclosure and verified pricing for the exact model', () => {
    const known = EXPLAIN_SETTINGS.model;
    const verified = { ...MODEL_PRICES, verified: true };
    expect(liveModelAllowed(known, false, verified)).toBe(false);
    expect(liveModelAllowed(known, true, { ...MODEL_PRICES, verified: false })).toBe(false);
    expect(liveModelAllowed('unpriced-test-model', true, verified)).toBe(false);
    expect(liveModelAllowed(known, true, verified)).toBe(true);
  });
});
