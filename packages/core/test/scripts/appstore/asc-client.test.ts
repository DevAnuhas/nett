import { describe, expect, it } from 'vitest';
import { ASC_API, AscError, createAscClient } from '../../../../../scripts/appstore/asc-client.ts';

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

const TOKEN = 'header.claims.signature';

async function token(): Promise<string> {
  return TOKEN;
}

function urlOf(input: string | URL | Request): string {
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
}

function bodyOf(init: RequestInit | undefined): unknown {
  return typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
}

function fakeFetch(responses: Response[]) {
  const calls: Call[] = [];
  async function fetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
    calls.push({
      url: urlOf(input),
      method: init?.method ?? 'GET',
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: bodyOf(init),
    });
    const next = responses.shift();
    if (next === undefined) throw new Error('unexpected request');
    return next;
  }
  return { calls, fetch };
}

async function caught(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
    return null;
  } catch (error) {
    return error;
  }
}

describe('createAscClient', () => {
  it('sends the bearer token and reads JSON:API data', async () => {
    const { calls, fetch } = fakeFetch([Response.json({ data: [{ id: '1', type: 'bundleIds' }] })]);
    const client = createAscClient({ token, fetch });
    await expect(
      client.get('/v1/bundleIds', { 'filter[identifier]': 'com.example.app' }),
    ).resolves.toStrictEqual({
      data: [{ id: '1', type: 'bundleIds' }],
    });
    expect(calls).toMatchObject([
      {
        url: `${ASC_API}/v1/bundleIds?filter%5Bidentifier%5D=com.example.app`,
        headers: { authorization: `Bearer ${TOKEN}` },
      },
    ]);
  });

  it('follows next links until the last page', async () => {
    const { calls, fetch } = fakeFetch([
      Response.json({ data: [{ id: '1' }], links: { next: `${ASC_API}/v1/builds?cursor=2` } }),
      Response.json({ data: [{ id: '2' }], links: { next: `${ASC_API}/v1/builds?cursor=3` } }),
      Response.json({ data: [{ id: '3' }], links: {} }),
    ]);
    const client = createAscClient({ token, fetch });
    await expect(client.getAll('/v1/builds', { limit: '200' })).resolves.toStrictEqual([
      { id: '1' },
      { id: '2' },
      { id: '3' },
    ]);
    expect(calls.map((call) => call.url)).toStrictEqual([
      `${ASC_API}/v1/builds?limit=200`,
      `${ASC_API}/v1/builds?cursor=2`,
      `${ASC_API}/v1/builds?cursor=3`,
    ]);
  });

  it('never sends the token to another host, even when a next link points there', async () => {
    const { calls, fetch } = fakeFetch([
      Response.json({ data: [{ id: '1' }], links: { next: 'https://elsewhere.example/v1/builds?cursor=2' } }),
    ]);
    const client = createAscClient({ token, fetch });
    await expect(client.getAll('/v1/builds')).rejects.toThrow(/outside App Store Connect/u);
    expect(calls).toHaveLength(1);
  });

  it('posts a JSON body and returns the created resource', async () => {
    const { calls, fetch } = fakeFetch([
      Response.json({ data: { id: 'g1', type: 'subscriptionGroups' } }, { status: 201 }),
    ]);
    const client = createAscClient({ token, fetch });
    const body = { data: { type: 'subscriptionGroups', attributes: { referenceName: 'Nett' } } };
    await expect(client.post('/v1/subscriptionGroups', body)).resolves.toStrictEqual({
      data: { id: 'g1', type: 'subscriptionGroups' },
    });
    expect(calls).toMatchObject([{ method: 'POST', body, headers: { 'content-type': 'application/json' } }]);
  });

  it('answers null for 204 No Content', async () => {
    const { fetch } = fakeFetch([new Response(null, { status: 204 })]);
    const client = createAscClient({ token, fetch });
    await expect(client.patch('/v1/subscriptions/1', { data: {} })).resolves.toBeNull();
  });

  it("turns Apple's error list into one message with the status, without the token", async () => {
    const { fetch } = fakeFetch([
      Response.json(
        {
          errors: [
            {
              status: '409',
              code: 'ENTITY_ERROR.ATTRIBUTE.INVALID',
              title: 'Invalid',
              detail: 'Name is taken',
            },
          ],
        },
        { status: 409 },
      ),
    ]);
    const client = createAscClient({ token, fetch });
    const error = await caught(client.post('/v1/subscriptions', {}));
    expect(error).toBeInstanceOf(AscError);
    expect(error).toMatchObject({ status: 409, code: 'ENTITY_ERROR.ATTRIBUTE.INVALID' });
    expect(String(error)).toContain('Name is taken');
    expect(String(error)).toContain('POST /v1/subscriptions');
    expect(String(error)).not.toContain(TOKEN);
  });

  it('reports a non-JSON error body by status alone', async () => {
    const { fetch } = fakeFetch([new Response('<html>bad gateway</html>', { status: 502 })]);
    const client = createAscClient({ token, fetch });
    await expect(client.get('/v1/apps')).rejects.toMatchObject({ status: 502, code: null });
  });

  it('refuses a path that is not an API path', async () => {
    const { calls, fetch } = fakeFetch([]);
    const client = createAscClient({ token, fetch });
    await expect(client.get('https://elsewhere.example/v1/apps')).rejects.toThrow(/API path/u);
    expect(calls).toHaveLength(0);
  });
});
