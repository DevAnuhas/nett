/**
 * The `news` Edge Function's handler (docs/email.md "The `news` function's public endpoints",
 * D-176, D-189, D-190) over Web-standard Request/Response, runtime-agnostic and tested in Node with
 * real Requests. Requests arrive as /news/<route>:
 *
 *   POST /news/subscribe       email, source=footer, consent_version   (the website's footer)
 *   POST /news/confirm         t                                       (the website's confirm page)
 *   POST /news/unsubscribe     u (query or body)                       (one click, RFC 8058; the website's page)
 *   GET  /news/unsubscribe     u (query)                               (the one-click URL opened in a browser)
 *   POST /news/resend-webhook  Resend's event, Svix-signed
 *
 * - **Answers.** A form post is answered with 303 to a result page on the website; a request with
 *   `Accept: application/json` gets `{ status }` with its code. An unsubscribe POST without
 *   `Origin` is a mail provider's one click (RFC 8058): whatever its body, it gets a plain status
 *   (200 unsubscribed, 400 invalid for a token that is not one), never a redirect. A GET of the
 *   one-click URL (a mail client opening it in a browser, or a link scanner) changes nothing: 303 to
 *   the website's unsubscribe page for the token, whose button posts it. A database or Resend
 *   failure is `unavailable` (503), never a stack or a detail.
 * - **Origins.** CORS allows the website's origin only. A browser post from any other origin
 *   (`Origin` present and not the website's) is refused, so another site cannot make its visitors
 *   sign addresses up; a mail provider's one-click and Resend send no Origin.
 * - **Limits.** Bodies of the website's calls are at most 8 KiB; the webhook's 64 KiB (Resend's events
 *   are small, but its bounce diagnostics vary). URL-encoded, multipart and JSON bodies are read.
 * - **The webhook** checks the signature over the raw body before reading it as JSON; a missing
 *   secret refuses everything (401). An event it cannot apply for a database failure is 503, so
 *   Resend retries.
 */
import type { ConfirmAnswer, SubscribeAnswer, UnsubscribeAnswer } from '../contracts-news.ts';
import { BodyTooLargeError, NO_STORE, json, parseJsonBytes, readBodyLimited } from '../platform/http.ts';
import type { NewsDeps } from './deps.ts';
import { clockOf } from './deps.ts';
import { unsubscribePage } from './emails.ts';
import type { NewsLinks } from './emails.ts';
import { confirm, subscribeFromFooter, unsubscribeOneClick } from './footer.ts';
import { clientIp } from './ip.ts';
import { verifyWebhookSignature } from './resend.ts';
import { applyResendEvent, parseResendEvent } from './webhook.ts';

/** The website's calls: a form or a small JSON body. */
export const NEWS_BODY_MAX_BYTES = 8 * 1024;
/** Resend's webhook deliveries. */
export const WEBHOOK_BODY_MAX_BYTES = 64 * 1024;

const FORM_ROUTES = ['/news/subscribe', '/news/confirm', '/news/unsubscribe'] as const;
type FormRoute = (typeof FORM_ROUTES)[number];
const WEBHOOK_ROUTE = '/news/resend-webhook';

export interface NewsHandlerDeps extends NewsDeps {
  /** RESEND_WEBHOOK_SECRET. Null: every webhook delivery is refused (401). */
  webhookSecret: string | null;
}

type Answer = SubscribeAnswer | ConfirmAnswer | UnsubscribeAnswer | 'too_large' | 'forbidden';

/** Each answer's code, and the website page a form post lands on. */
const ANSWERS: Readonly<Record<Answer, { status: number; page: string }>> = {
  sent: { status: 202, page: '/news/check-your-email' },
  try_tomorrow: { status: 429, page: '/news/try-tomorrow' },
  invalid: { status: 400, page: '/news/form-error' },
  unavailable: { status: 503, page: '/news/form-error' },
  confirmed: { status: 200, page: '/news/confirmed' },
  expired: { status: 410, page: '/news/link-expired' },
  unsubscribed: { status: 200, page: '/news/unsubscribed' },
  too_large: { status: 413, page: '/news/form-error' },
  forbidden: { status: 403, page: '/news/form-error' },
};

function isFormRoute(path: string): path is FormRoute {
  return (FORM_ROUTES as readonly string[]).includes(path);
}

function originOf(url: string): string {
  return new URL(url).origin;
}

/** CORS for the website, and only for it. */
function corsHeaders(req: Request, site: string): Record<string, string> {
  return req.headers.get('origin') === site
    ? { 'access-control-allow-origin': site, vary: 'Origin' }
    : { vary: 'Origin' };
}

function wantsJson(req: Request): boolean {
  return (req.headers.get('accept') ?? '').toLowerCase().includes('application/json');
}

function answer(req: Request, site: string, word: Answer, opts: { json?: boolean } = {}): Response {
  const { status, page } = ANSWERS[word];
  const cors = corsHeaders(req, site);
  if (opts.json === true || wantsJson(req)) return json({ status: word }, status, cors);
  return new Response(null, { status: 303, headers: { ...NO_STORE, ...cors, location: `${site}${page}` } });
}

function mediaType(req: Request): string {
  return (req.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
}

/** The string fields of a parsed form (files are not fields here). */
function stringFields(form: FormData): Map<string, string> {
  return new Map([...form.entries()].filter((e): e is [string, string] => typeof e[1] === 'string'));
}

/**
 * The body's fields as strings: a URL-encoded or multipart form (RFC 8058 §3.2: a one-click POST
 * SHOULD be multipart), or a JSON object's string values. Null when it is none of them, or broken.
 */
async function fieldsOf(req: Request, bytes: Uint8Array): Promise<Map<string, string> | null> {
  const type = mediaType(req);
  if (type === 'application/x-www-form-urlencoded') {
    return new Map(new URLSearchParams(new TextDecoder().decode(bytes)).entries());
  }
  if (type === 'multipart/form-data') {
    try {
      const contentType = req.headers.get('content-type') ?? '';
      const parsed = new Response(new Uint8Array(bytes), { headers: { 'content-type': contentType } });
      return stringFields(await parsed.formData());
    } catch {
      return null;
    }
  }
  if (type === 'application/json') {
    const body = parseJsonBytes(bytes);
    if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
    return new Map(Object.entries(body).filter((e): e is [string, string] => typeof e[1] === 'string'));
  }
  return null;
}

/** The body, at most `max` bytes, or `too_large`. */
async function bodyOf(req: Request, max: number): Promise<Uint8Array | 'too_large'> {
  try {
    return await readBodyLimited(req, max);
  } catch (error) {
    if (error instanceof BodyTooLargeError) return 'too_large';
    throw error;
  }
}

async function formCall(
  req: Request,
  route: Exclude<FormRoute, '/news/unsubscribe'>,
  fields: Map<string, string>,
  deps: NewsHandlerDeps,
): Promise<Answer> {
  if (route === '/news/subscribe') {
    return subscribeFromFooter(deps, {
      email: fields.get('email'),
      source: fields.get('source'),
      consentVersion: fields.get('consent_version'),
      ip: clientIp(req),
    });
  }
  return confirm(deps, fields.get('t'));
}

async function handleForm(
  req: Request,
  route: Exclude<FormRoute, '/news/unsubscribe'>,
  deps: NewsHandlerDeps,
  site: string,
): Promise<Response> {
  const origin = req.headers.get('origin');
  if (origin !== null && origin !== site) return answer(req, site, 'forbidden');
  const bytes = await bodyOf(req, NEWS_BODY_MAX_BYTES);
  if (bytes === 'too_large') return answer(req, site, 'too_large');
  const fields = await fieldsOf(req, bytes);
  if (fields === null) return answer(req, site, 'invalid');
  try {
    return answer(req, site, await formCall(req, route, fields, deps));
  } catch (error) {
    deps.onError?.(`news ${route}`, error);
    return answer(req, site, 'unavailable');
  }
}

/**
 * POST /news/unsubscribe. A request without `Origin` is a mail provider's one-click POST (RFC 8058),
 * whatever its body (multipart, URL-encoded, empty, a type Nett does not read): the token is in
 * the List-Unsubscribe URL's query, and the answer is a plain status, never a redirect (§3.1). The
 * website's page posts from its own origin and gets the usual 303. The token is read from the query,
 * else from the body.
 */
async function handleUnsubscribe(req: Request, deps: NewsHandlerDeps, site: string): Promise<Response> {
  const origin = req.headers.get('origin');
  const oneClick = origin === null;
  if (!oneClick && origin !== site) return answer(req, site, 'forbidden');
  const bytes = await bodyOf(req, NEWS_BODY_MAX_BYTES);
  if (bytes === 'too_large') return answer(req, site, 'too_large', { json: oneClick });
  const fromQuery = new URL(req.url).searchParams.get('u');
  const fields = fromQuery === null ? await fieldsOf(req, bytes) : null;
  const token = fromQuery ?? fields?.get('u') ?? null;
  try {
    return answer(req, site, await unsubscribeOneClick(deps, token), { json: oneClick });
  } catch (error) {
    deps.onError?.('news /news/unsubscribe', error);
    return answer(req, site, 'unavailable', { json: oneClick });
  }
}

/**
 * GET (or HEAD) of the one-click URL: a mail client that opens List-Unsubscribe in a browser, or a
 * link scanner. It changes nothing: 303 to the website's page for the token, whose button posts it;
 * without a token, to the website's form error.
 */
function toUnsubscribePage(req: Request, links: NewsLinks, site: string): Response {
  const token = new URL(req.url).searchParams.get('u');
  const location = token === null ? `${site}${ANSWERS.invalid.page}` : unsubscribePage(links, token);
  return new Response(null, { status: 303, headers: { ...NO_STORE, location } });
}

async function handleWebhook(req: Request, deps: NewsHandlerDeps): Promise<Response> {
  const bytes = await bodyOf(req, WEBHOOK_BODY_MAX_BYTES);
  if (bytes === 'too_large') return json({ status: 'too_large' }, 413);
  const deliveryId = req.headers.get('svix-id');
  const verified =
    deps.webhookSecret !== null &&
    deliveryId !== null &&
    (await verifyWebhookSignature({
      secret: deps.webhookSecret,
      id: deliveryId,
      timestamp: req.headers.get('svix-timestamp'),
      signature: req.headers.get('svix-signature'),
      body: bytes,
      now: clockOf(deps),
    }));
  if (!verified || deliveryId === null) return new Response(null, { status: 401, headers: NO_STORE });
  const event = parseResendEvent(parseJsonBytes(bytes), deliveryId);
  if (event === null) return json({ status: 'invalid' }, 400);
  try {
    return json({ status: await applyResendEvent(deps, event) }, 200);
  } catch (error) {
    deps.onError?.('news webhook', error);
    return json({ status: 'unavailable' }, 503);
  }
}

export function createNewsHandler(deps: NewsHandlerDeps): (req: Request) => Promise<Response> {
  const site = originOf(deps.links.site);
  return async (req) => {
    const path = new URL(req.url).pathname;
    if (path === WEBHOOK_ROUTE) {
      if (req.method !== 'POST') return json({ status: 'method_not_allowed' }, 405, { allow: 'POST' });
      return handleWebhook(req, deps);
    }
    if (!isFormRoute(path)) return json({ status: 'not_found' }, 404);
    if (req.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          ...corsHeaders(req, site),
          'access-control-allow-methods': 'POST',
          'access-control-allow-headers': 'content-type, accept',
          'access-control-max-age': '600',
        },
      });
    }
    const unsubscribe = path === '/news/unsubscribe';
    if (unsubscribe && (req.method === 'GET' || req.method === 'HEAD')) {
      return toUnsubscribePage(req, deps.links, site);
    }
    if (req.method !== 'POST') {
      return json({ status: 'method_not_allowed' }, 405, {
        allow: unsubscribe ? 'GET, HEAD, POST, OPTIONS' : 'POST, OPTIONS',
        ...corsHeaders(req, site),
      });
    }
    if (unsubscribe) return handleUnsubscribe(req, deps, site);
    return handleForm(req, path, deps, site);
  };
}
