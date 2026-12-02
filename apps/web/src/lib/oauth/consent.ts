/**
 * The OAuth consent page's data, from Supabase Auth's OAuth server. Pure, so every branch is
 * tested. Supabase's own scopes (openid, email) are not nett's: the owner picks nett's scope
 * (read or read and write) on the page. Client logos are not shown: an app picks its own logo,
 * and the name plus its site is what the owner should judge.
 */
import type { OAuthAuthorizationDetails, OAuthRedirect } from '@supabase/supabase-js';

export interface ConsentClient {
  id: string;
  name: string;
  /** The client's own site, e.g. 'assistant.example.com'; null when it gave none we can read. */
  host: string | null;
}

export interface ConsentRequest {
  authorizationId: string;
  client: ConsentClient;
  email: string;
}

export type ConsentView =
  | { kind: 'ask'; request: ConsentRequest }
  /** Already agreed earlier: straight back to the app. */
  | { kind: 'return'; url: string }
  | { kind: 'invalid' };

const AUTHORIZATION_ID = /^[\w-]{1,128}$/u;

export function authorizationIdParam(value?: string | string[]): string | null {
  return typeof value === 'string' && AUTHORIZATION_ID.test(value) ? value : null;
}

function webUrl(text: string): URL | null {
  if (!URL.canParse(text)) return null;
  const url = new URL(text);
  return url.protocol === 'https:' || url.protocol === 'http:' ? url : null;
}

/** Only web addresses: never a script, data or relative URL. http is allowed for localhost-style clients. */
export function safeRedirect(text: string): string | null {
  return webUrl(text) === null ? null : text;
}

export function consentView(data: OAuthAuthorizationDetails | OAuthRedirect): ConsentView {
  if ('redirect_url' in data) {
    const url = safeRedirect(data.redirect_url);
    return url === null ? { kind: 'invalid' } : { kind: 'return', url };
  }
  const host = webUrl(data.client.uri)?.host ?? null;
  const name = data.client.name.trim() === '' ? (host ?? 'An app') : data.client.name.trim();
  return {
    kind: 'ask',
    request: {
      authorizationId: data.authorization_id,
      client: { id: data.client.id, name, host },
      email: data.user.email,
    },
  };
}
