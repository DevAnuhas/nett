/**
 * The website's security headers. Pure, so next.config.ts, proxy.ts and their tests share one
 * definition.
 *
 * Pages get a Content-Security-Policy with a fresh nonce on every request (proxy.ts). Scripts run
 * only from the website's own origin, or inline with the nonce: there is no 'unsafe-inline' and no
 * 'strict-dynamic', so no script from another origin can load, even through one of ours. The price
 * is that no page is prerendered, because a nonce cannot be baked into static HTML (D-159). Styles
 * come from the site's own stylesheets only, so no component may set a `style` attribute.
 *
 * One other origin is named, in one directive: the news form and the confirmation button post to
 * the `news` Edge Function (lib/news/contract.ts). Nothing is loaded from it.
 */
// A relative import: next.config.ts loads this module, before the '@/' alias exists.
import { NEWS_FUNCTION_ORIGIN } from '../news/contract';

export interface HeaderEntry {
  key: string;
  value: string;
}

/** On every response. HSTS has no `preload`: that is a one-way registration for the owner to decide. */
export const SECURITY_HEADERS: readonly HeaderEntry[] = [
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
];

/** For responses that are data (the API, the tool reference as JSON): nothing loads, nothing runs. */
export const DATA_CONTENT_SECURITY_POLICY = "default-src 'none'; frame-ancestors 'none'";

/** Base64 as `btoa` writes it, long enough to hold 128 bits. Nothing else may enter the header. */
const NONCE = /^[A-Za-z0-9+/]{22,}={0,2}$/u;

interface PolicyInput {
  /** This request's nonce (createNonce). */
  nonce: string;
  /** `next dev`: React needs eval for its error overlay, and the dev server restyles and reloads over a socket. */
  development: boolean;
}

export type CspDirective = readonly [name: string, value: string];

/** The policy as directives, in the order they are sent. */
export function cspDirectives({ nonce, development }: PolicyInput): readonly CspDirective[] {
  if (!NONCE.test(nonce)) throw new Error('not a usable nonce');
  const script = `'self' 'nonce-${nonce}'`;
  return [
    ['default-src', "'self'"],
    ['script-src', development ? `${script} 'unsafe-eval'` : script],
    ['style-src', development ? "'self' 'unsafe-inline'" : `'self' 'nonce-${nonce}'`],
    ['img-src', "'self' data:"],
    ['font-src', "'self'"],
    ['connect-src', development ? "'self' ws:" : "'self'"],
    ['object-src', "'none'"],
    ['base-uri', "'none'"],
    ['form-action', `'self' ${NEWS_FUNCTION_ORIGIN}`],
    ['frame-ancestors', "'none'"],
    ...(development ? [] : [['upgrade-insecure-requests', ''] as const]),
  ];
}

/** The Content-Security-Policy header of one page response. */
export function contentSecurityPolicy(input: PolicyInput): string {
  return cspDirectives(input)
    .map(([name, value]) => (value === '' ? name : `${name} ${value}`))
    .join('; ');
}

/** 144 random bits as base64: a new one for every request. */
export function createNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  return btoa(String.fromCodePoint(...bytes));
}
