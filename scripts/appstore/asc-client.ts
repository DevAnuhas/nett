/**
 * A small App Store Connect API client for the release scripts (docs/appstore/README.md): bearer
 * token per request, JSON:API pages followed through `links.next`, Apple's error list turned into
 * one message. The token is only ever sent to api.appstoreconnect.apple.com.
 */

export const ASC_API = 'https://api.appstoreconnect.apple.com';

export type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface JsonApiDocument {
  data?: unknown;
  included?: unknown[];
  links?: { next?: string };
}

export class AscError extends Error {
  readonly status: number;
  readonly code: string | null;
  constructor(request: string, status: number, code: string | null, detail: string) {
    super(
      `App Store Connect ${request} failed (${status}${code === null ? '' : ` ${code}`})${detail === '' ? '' : `: ${detail}`}`,
    );
    this.name = 'AscError';
    this.status = status;
    this.code = code;
  }
}

interface AscErrorItem {
  code: string | null;
  text: string;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function stringAt(value: Record<string, unknown>, key: string): string | null {
  const field = value[key];
  return typeof field === 'string' ? field : null;
}

/** Apple's `{ errors: [{ code, title, detail }] }`, read defensively. */
function errorItems(body: unknown): AscErrorItem[] {
  if (!isObject(body) || !Array.isArray(body.errors)) return [];
  return body.errors
    .filter((item) => isObject(item))
    .map((item) => ({
      code: stringAt(item, 'code'),
      text: stringAt(item, 'detail') ?? stringAt(item, 'title') ?? '',
    }));
}

/** A JSON:API document's parts this client uses; anything else is ignored. */
function toDocument(body: unknown): JsonApiDocument {
  if (!isObject(body)) return {};
  const doc: JsonApiDocument = { data: body.data };
  if (Array.isArray(body.included)) doc.included = body.included;
  if (isObject(body.links)) {
    const next = stringAt(body.links, 'next');
    doc.links = next === null ? {} : { next };
  }
  return doc;
}

function urlFor(path: string, query: Record<string, string> = {}): URL {
  if (!path.startsWith('/v')) throw new Error(`Expected an App Store Connect API path, got ${path}`);
  const url = new URL(path, ASC_API);
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
  return url;
}

function sameApi(next: string): URL {
  const url = new URL(next);
  if (url.origin !== ASC_API) {
    throw new Error('A next link points outside App Store Connect; not following it');
  }
  return url;
}

async function failure(request: string, res: Response): Promise<AscError> {
  const body: unknown = await res.json().catch(() => null);
  const items = errorItems(body);
  const detail = items
    .map((item) => item.text)
    .filter((text) => text !== '')
    .join('; ');
  return new AscError(request, res.status, items[0]?.code ?? null, detail);
}

export interface AscClient {
  get: (path: string, query?: Record<string, string>) => Promise<JsonApiDocument>;
  /** Every item of a list, across pages. */
  getAll: (path: string, query?: Record<string, string>) => Promise<unknown[]>;
  post: (path: string, body: unknown) => Promise<JsonApiDocument | null>;
  patch: (path: string, body: unknown) => Promise<JsonApiDocument | null>;
}

export function createAscClient(deps: { token: () => Promise<string>; fetch: Fetch }): AscClient {
  async function send(method: string, url: URL, body?: unknown): Promise<JsonApiDocument | null> {
    const headers: Record<string, string> = {
      authorization: `Bearer ${await deps.token()}`,
      accept: 'application/json',
    };
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await deps.fetch(url.toString(), {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!res.ok) throw await failure(`${method} ${url.pathname}`, res);
    if (res.status === 204) return null;
    const parsed: unknown = await res.json();
    return toDocument(parsed);
  }

  async function get(path: string, query?: Record<string, string>): Promise<JsonApiDocument> {
    return (await send('GET', urlFor(path, query))) ?? {};
  }

  async function getAll(path: string, query?: Record<string, string>): Promise<unknown[]> {
    const items: unknown[] = [];
    let url: URL | null = urlFor(path, query);
    while (url !== null) {
      // oxlint-disable-next-line no-await-in-loop -- pages are sequential by nature
      const page: JsonApiDocument = (await send('GET', url)) ?? {};
      if (Array.isArray(page.data)) items.push(...(page.data as unknown[]));
      url = page.links?.next === undefined ? null : sameApi(page.links.next);
    }
    return items;
  }

  return {
    get,
    getAll,
    post: async (path, body) => send('POST', urlFor(path), body),
    patch: async (path, body) => send('PATCH', urlFor(path), body),
  };
}
