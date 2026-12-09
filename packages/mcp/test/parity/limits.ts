/**
 * Parity at the edges of a request (docs/mcp-server.md §2): the request ceiling of each host, bodies
 * that are not JSON, and what the 96 KiB preview limit counts. A body over the ceiling or one that is
 * not JSON gets the answer the Supabase function gives today: the challenge without a token, then
 * the protocol's own error once the token has been checked, always with the CORS headers.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createAgentToken } from '@nett/server/access.ts';
import { CORS, MAX_PREVIEW_BYTES, MAX_REQUEST_BYTES } from '../../src/server.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { CASES } from '../cases.ts';
import { EXPECTED_KEYS } from '../expected-keys.ts';
import type { McpHost } from './host.ts';
import { hostKit, rpcBody, setupKeys, toolAnswerOf } from './kit.ts';
import type { Keys } from './kit.ts';

/** A tools/list request whose JSON is exactly `bytes` long (ASCII, so characters are bytes). */
function toolsListOfSize(bytes: number): string {
  const empty = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { padding: '' } });
  return empty.replace('"padding":""', `"padding":"${'x'.repeat(bytes - empty.length)}"`);
}

/** What a JSON answer says, the challenge, and whether a browser client may read the challenge. */
async function answerOf(res: Response) {
  return {
    status: res.status,
    challenge: res.headers.get('www-authenticate'),
    exposed: res.headers.get('access-control-expose-headers'),
    body: (await res.json()) as unknown,
  };
}

const NOT_JSON = { code: -32_700, message: 'Parse error: Invalid JSON' };
const NOT_A_MESSAGE = {
  code: -32_600,
  message: 'Bad Request: the request body is not a valid JSON-RPC message',
};

/**
 * Bodies a client might send that are not one JSON-RPC message or batch, the protocol's error for
 * each once the token has been checked, and whether that check records the token's use: not for
 * text that is not JSON, as today for JSON that is not an object or an array (which a web
 * framework's strict JSON parser refuses as not JSON).
 */
const NOT_JSON_RPC: readonly (readonly [string, { error: typeof NOT_JSON; used: boolean }])[] = [
  ['', { error: NOT_JSON, used: false }],
  ['{nope', { error: NOT_JSON, used: false }],
  ['[1,', { error: NOT_JSON, used: false }],
  ['{"jsonrpc":"2.0","id":1,"method":', { error: NOT_JSON, used: false }],
  ['null', { error: NOT_A_MESSAGE, used: true }],
  ['42', { error: NOT_A_MESSAGE, used: true }],
  ['"text"', { error: NOT_A_MESSAGE, used: true }],
];

/** The text of a preview's result: its JSON, opening with the status. */
const PREVIEW_RESULT_TEXT: unknown = expect.stringMatching(/^\{"status":/u);

/** What a preview padded past 96 KiB with whitespace, but within it as JSON, gets on each kind of host. */
const PADDED_PREVIEW = {
  'bytes sent': {
    isError: true,
    text: 'Error (invalid_input): Preview requests must fit in 96 KiB.',
    keys: [],
  },
  're-serialised JSON': {
    isError: false,
    text: PREVIEW_RESULT_TEXT,
    keys: EXPECTED_KEYS.preview_bank_feed.toSorted(),
  },
} as const;

export function describeLimitParity(host: McpHost): void {
  const kit = hostKit(host);

  describe(`the edges of a request on ${host.name}`, () => {
    let keys: Keys;
    let user: TestUser;

    beforeAll(async () => {
      keys = await setupKeys(host);
      user = await createTestUser('mcp-parity-limits');
    });

    /** A read token of the test's own, and whether its use has been recorded since. */
    async function freshToken(): Promise<{ token: string; used: () => Promise<boolean> }> {
      const { token, item } = await asUser(user, async (ctx) =>
        createAgentToken(ctx, { name: 'Edges', scope: 'read' }),
      );
      return {
        token,
        used: async () => {
          const [row] = await testSql()<{ used: boolean }[]>`
            select last_used_at is not null as used from nett.agent_tokens where id = ${item.id}`;
          return row?.used === true;
        },
      };
    }

    afterAll(async () => {
      await deleteTestUsers(user);
    });

    it(`takes a body of exactly its ceiling (${host.requestCeilingBytes} bytes), recording the token's use`, async () => {
      const handler = host.handler(keys.options);
      const { token, used } = await freshToken();
      const text = toolsListOfSize(host.requestCeilingBytes);
      expect(new TextEncoder().encode(text).byteLength).toBe(host.requestCeilingBytes);
      const res = await handler(kit.rawRequest(token, text));
      const list = await rpcBody(res);
      expect([
        res.status,
        z.looseObject({ tools: z.array(z.unknown()) }).parse(list.result).tools,
        await used(),
      ]).toStrictEqual([200, expect.any(Array), true]);
    });

    it('answers one byte over its ceiling with the challenge without a token, and the 413 with one, using no token', async () => {
      const handler = host.handler(keys.options);
      const { token, used } = await freshToken();
      const text = toolsListOfSize(host.requestCeilingBytes + 1);
      const [anonymous, signedIn] = await Promise.all([
        handler(kit.rawRequest(null, text)).then(answerOf),
        handler(kit.rawRequest(token, text)).then(answerOf),
      ]);
      expect({ anonymous, signedIn, used: await used() }).toStrictEqual({
        anonymous: {
          status: 401,
          challenge: `Bearer resource_metadata="${host.resource}/.well-known/oauth-protected-resource"`,
          exposed: CORS['access-control-expose-headers'],
          body: { error: 'unauthorized', error_description: 'Authentication required.' },
        },
        signedIn: {
          status: 413,
          challenge: null,
          exposed: CORS['access-control-expose-headers'],
          body: {
            jsonrpc: '2.0',
            error: {
              code: -32_000,
              message: `Payload Too Large: Request body must not exceed ${MAX_REQUEST_BYTES} bytes`,
            },
            id: null,
          },
        },
        used: false,
      });
    });

    it('answers a body that is not JSON with the challenge without a token, and the parse error with one', async () => {
      const handler = host.handler(keys.options);
      const answers = await Promise.all(
        NOT_JSON_RPC.map(async ([text]) => {
          const { token, used } = await freshToken();
          return {
            anonymous: await handler(kit.rawRequest(null, text)).then(answerOf),
            signedIn: await handler(kit.rawRequest(token, text)).then(answerOf),
            used: await used(),
          };
        }),
      );
      expect(answers).toStrictEqual(
        NOT_JSON_RPC.map(([, expected]) => ({
          anonymous: {
            status: 401,
            challenge: `Bearer resource_metadata="${host.resource}/.well-known/oauth-protected-resource"`,
            exposed: CORS['access-control-expose-headers'],
            body: { error: 'unauthorized', error_description: 'Authentication required.' },
          },
          signedIn: {
            status: 400,
            challenge: null,
            exposed: CORS['access-control-expose-headers'],
            body: { jsonrpc: '2.0', error: expected.error, id: null },
          },
          used: expected.used,
        })),
      );
    });

    it(`counts the ${host.previewLimitCounts} against the 96 KiB preview limit`, async () => {
      const handler = host.handler(keys.options);
      const { token } = await freshToken();
      const message = JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'preview_bank_feed', arguments: CASES.preview_bank_feed.good[0] },
      });
      // Within the limit as JSON, over it as sent: a client that pads its JSON with whitespace.
      const padded = `{${' '.repeat(MAX_PREVIEW_BYTES)}${message.slice(1)}`;
      expect([message.length <= MAX_PREVIEW_BYTES, padded.length > MAX_PREVIEW_BYTES]).toStrictEqual([
        true,
        true,
      ]);
      const answer = await toolAnswerOf(await handler(kit.rawRequest(token, padded)));
      expect({
        isError: answer.isError,
        text: answer.text,
        keys: Object.keys(answer.structured).toSorted(),
      }).toStrictEqual(PADDED_PREVIEW[host.previewLimitCounts]);
    });
  });
}
