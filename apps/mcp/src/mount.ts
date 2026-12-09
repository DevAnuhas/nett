/**
 * createNettMcpHandler mounted in xmcp's HTTP server (docs/mcp-server.md §1, D-167). xmcp's own MCP
 * server validates tool input before any handler runs and answers unknown tools itself, so no call
 * could reach callTool's audited path through it; instead every request xmcp does not answer itself
 * (its home page, /health and server card) goes to the Web-standard handler packages/mcp already
 * serves the Supabase function with, and xmcp's own MCP route is never reached.
 *
 * xmcp's server is Express, and Express parses a JSON body before any middleware runs. So:
 * - a parsed body is handed on re-serialised, the same JSON without the client's whitespace (the
 *   preview limit counts that, D-168); any other body is handed on as the client sent it;
 * - a body Express refused is handed on so the handler answers it as it always has: text that is
 *   not JSON as the text itself (Express keeps it), a body over the ceiling as a request that
 *   declares its length (D-169);
 * - nothing here writes a request, a body or a token to the log, and Express's own error page,
 *   which prints the error with the body it kept, is never reached.
 */
// oxlint-disable-next-line import/no-nodejs-modules -- the adapter between Node's HTTP server and the Web handler
import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'node:http';
// oxlint-disable-next-line import/no-nodejs-modules -- streams bodies between Node and Web streams
import { Readable } from 'node:stream';
// oxlint-disable-next-line import/no-nodejs-modules -- streams bodies between Node and Web streams
import { pipeline } from 'node:stream/promises';
// oxlint-disable-next-line import/no-nodejs-modules -- the type Readable.fromWeb takes
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { withCors } from '@nett/mcp';

export type WebHandler = (request: Request) => Promise<Response>;

/** Node's request as Express hands it on: with the body Express parsed, if it parsed one. */
export type ExpressRequest = IncomingMessage & { body?: unknown; originalUrl?: string };
type Next = (error?: unknown) => void;
type Middleware = (req: ExpressRequest, res: ServerResponse, next: Next) => Promise<void>;
type ErrorMiddleware = (
  error: unknown,
  req: ExpressRequest,
  res: ServerResponse,
  next: Next,
) => Promise<void>;

/** The MCP endpoint and its RFC 9728 metadata at the three paths of docs/mcp-server.md §3. */
export function isMountedPath(pathname: string): boolean {
  return (
    pathname === '/mcp' ||
    pathname.startsWith('/mcp/') ||
    pathname === '/.well-known/oauth-protected-resource' ||
    pathname === '/.well-known/oauth-protected-resource/mcp'
  );
}

/** Headers that describe one hop or the body's encoding as sent, not the request Nett reads. */
const HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-connection',
  'transfer-encoding',
  'upgrade',
  'te',
  'trailer',
  'expect',
]);
/** Headers that describe the body as sent, and so not a body Express parsed and Nett re-serialised. */
const SENT_BODY_HEADERS = new Set(['content-length', 'content-encoding']);

const HOST = /^[a-z0-9.-]+(?::\d{1,5})?$/iu;

function requestUrl(req: ExpressRequest): URL {
  const host = req.headers.host ?? '';
  return new URL(`https://${HOST.test(host) ? host : 'localhost'}${req.originalUrl ?? req.url ?? '/'}`);
}

function webHeaders(headers: IncomingHttpHeaders, keepSentBody: boolean): Headers {
  const out = new Headers();
  for (const [name, value] of Object.entries(headers)) {
    const skip = HOP_HEADERS.has(name) || (!keepSentBody && SENT_BODY_HEADERS.has(name));
    if (value !== undefined && !skip) out.set(name, Array.isArray(value) ? value.join(', ') : value);
  }
  return out;
}

/** The body as Nett reads it: what Express parsed, re-serialised, or the stream as the client sent it. */
type Body = { kind: 'none' } | { kind: 'text'; text: string } | { kind: 'sent' };

/** A Web request of this method may not carry a body, even when the client sent one. */
function bodiless(method: string | undefined): boolean {
  return method === 'GET' || method === 'HEAD';
}

function bodyOf(req: ExpressRequest): Body {
  if (bodiless(req.method)) return { kind: 'none' };
  // Express's JSON parser reads the whole stream and accepts only an object or an array, and reads
  // an empty body as {}: a declared length of 0 was nothing, and goes on as nothing. (An empty body
  // sent in chunks, with no length, cannot be told from {} once parsed: D-168.)
  if (req.readableEnded) {
    const empty = req.headers['content-length'] === '0';
    return typeof req.body === 'object' && req.body !== null && !empty
      ? { kind: 'text', text: JSON.stringify(req.body) }
      : { kind: 'text', text: '' };
  }
  return { kind: 'sent' };
}

function webRequest(req: ExpressRequest, given: Body, signal: AbortSignal): Request {
  const body: Body = bodiless(req.method) ? { kind: 'none' } : given;
  const sent = body.kind === 'sent';
  const init: RequestInit & { duplex?: 'half' } = {
    method: req.method,
    headers: webHeaders(req.headers, sent),
    signal,
  };
  if (body.kind === 'text') init.body = body.text;
  if (sent) {
    const stream: unknown = Readable.toWeb(req);
    if (!(stream instanceof ReadableStream)) throw new TypeError('Readable.toWeb gave no ReadableStream');
    init.body = stream;
    init.duplex = 'half';
  }
  return new Request(requestUrl(req), init);
}

/** Writes `response` as the whole answer: no header an earlier middleware set (xmcp's CORS, Express's) stays. */
async function send(res: ServerResponse, response: Response): Promise<void> {
  for (const name of res.getHeaderNames()) res.removeHeader(name);
  res.statusCode = response.status;
  for (const [name, value] of response.headers) res.setHeader(name, value);
  if (response.body === null) {
    res.end();
    return;
  }
  // The same object at run time; TypeScript's DOM and Node libraries type it differently.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- see above
  const body = response.body as unknown as NodeReadableStream<Uint8Array>;
  try {
    await pipeline(Readable.fromWeb(body), res);
  } catch {
    // The client went away mid-answer: nothing is left to tell it.
    res.destroy();
  }
}

function json(status: number, error: string, description: string): Response {
  return withCors(
    Response.json(
      { error, error_description: description },
      { status, headers: { 'cache-control': 'no-store' } },
    ),
  );
}

const NOT_FOUND = (): Response => json(404, 'not_found', 'Nett serves MCP at /mcp.');
const INTERNAL = (): Response => json(500, 'internal', 'Something went wrong in Nett. Try again later.');

/** Aborted when the client goes away before the answer is written. */
function clientGone(res: ServerResponse): AbortSignal {
  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableFinished) controller.abort();
  });
  return controller.signal;
}

/** The handler's answer; a plain 500 if it throws, which createNettMcpHandler does not do by design. */
async function respond(handler: WebHandler, request: Request): Promise<Response> {
  try {
    return await handler(request);
  } catch (error) {
    // The name only: a message can quote the request.
    // oxlint-disable-next-line no-console -- the host's log sink (Vercel collects stderr)
    console.error('mcp request failed', error instanceof Error ? error.name : typeof error);
    return INTERNAL();
  }
}

async function answer(handler: WebHandler, request: Request, res: ServerResponse): Promise<void> {
  await send(res, await respond(handler, request));
}

/** What Express's JSON parser raised (body-parser): its kind, and what it kept of the body. */
interface BodyError {
  type: string;
  status: number;
  /** The text that is not JSON (entity.parse.failed). */
  body?: unknown;
  /** The length the client declared, if it declared one (entity.too.large). */
  length?: unknown;
  /** The ceiling it crossed (entity.too.large). */
  limit?: unknown;
}

function bodyError(error: unknown): BodyError | null {
  if (typeof error !== 'object' || error === null) return null;
  const type: unknown = Reflect.get(error, 'type');
  const status: unknown = Reflect.get(error, 'status');
  if (typeof type !== 'string' || typeof status !== 'number') return null;
  return {
    type,
    status,
    body: Reflect.get(error, 'body'),
    length: Reflect.get(error, 'length'),
    limit: Reflect.get(error, 'limit'),
  };
}

/**
 * The request the handler would have been given had Express not refused the body: the text itself
 * when it is not JSON, a request declaring a length over the ceiling when it was too large (the
 * handler refuses that by its length, after the token, as for any request). Null when nothing kept
 * of the body lets the handler answer it as it was sent.
 */
function replayOf(req: ExpressRequest, error: BodyError, signal: AbortSignal): Request | null {
  if (error.type === 'entity.parse.failed' && typeof error.body === 'string') {
    return webRequest(req, { kind: 'text', text: error.body }, signal);
  }
  if (error.type === 'entity.too.large' && typeof error.limit === 'number') {
    const declared = typeof error.length === 'number' ? error.length : 0;
    const headers = webHeaders(req.headers, false);
    headers.set('content-length', String(Math.max(declared, error.limit + 1)));
    // An empty body, not none: the handler treats a request with no body as one with nothing to
    // read and records the token's use, where it treats one over the ceiling as never read.
    return new Request(requestUrl(req), {
      method: req.method,
      headers,
      body: bodiless(req.method) ? null : '',
      signal,
    });
  }
  return null;
}

/**
 * Runs `work`, which answers the request. Whatever it throws is answered here too, never handed to
 * Express, whose error page would print it: a 500 when nothing was sent yet, else the connection
 * is closed, the only way left to end an answer that broke halfway.
 */
async function answering(res: ServerResponse, work: () => Promise<void>): Promise<void> {
  try {
    await work();
  } catch (error) {
    // oxlint-disable-next-line no-console -- the host's log sink (Vercel collects stderr); the name only
    console.error('mcp request failed', error instanceof Error ? error.name : typeof error);
    if (res.headersSent) res.destroy();
    else await send(res, INTERNAL());
  }
}

/**
 * xmcp's middleware export (src/middleware.ts): the mount, then the handler of the errors Express
 * raised before it. Neither ever calls `next`: a request ends here, whatever it is.
 */
export function nettMcpMiddleware(handler: WebHandler): [Middleware, ErrorMiddleware] {
  const mount: Middleware = async (req, res) => {
    await answering(res, async () => {
      const signal = clientGone(res);
      if (!isMountedPath(requestUrl(req).pathname)) {
        await send(res, NOT_FOUND());
        return;
      }
      await answer(handler, webRequest(req, bodyOf(req), signal), res);
    });
  };

  // Express tells an error handler by its four parameters, so `next` stays in the signature.
  // oxlint-disable-next-line eslint/no-unused-vars -- see above
  const errors: ErrorMiddleware = async (error, req, res, _next) => {
    await answering(res, async () => {
      if (res.headersSent) {
        // An answer broke halfway: closing the connection is the only way left to end it.
        res.destroy();
        return;
      }
      const signal = clientGone(res);
      if (!isMountedPath(requestUrl(req).pathname)) {
        await send(res, NOT_FOUND());
        return;
      }
      const refused = bodyError(error);
      const replay = refused === null ? null : replayOf(req, refused, signal);
      if (replay !== null) {
        await answer(handler, replay, res);
        return;
      }
      await send(
        res,
        refused === null || refused.status >= 500
          ? INTERNAL()
          : json(refused.status, 'invalid_request', 'Nett could not read the request body.'),
      );
    });
  };

  return [mount, errors];
}
