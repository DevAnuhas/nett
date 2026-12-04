/**
 * Supabase auth cookies for tests, holding access tokens signed by a local ES256 key that stands in
 * for the project's (synthetic; no network). The kit answers auth-js's key-set request itself, so
 * `getClaims` verifies every token for real, exactly as the web does in production.
 *
 * Each kit has its own project URL and key id: auth-js caches key sets per project for the whole
 * process, so one kit's key never reaches another test. Build a kit inside the test or a hook.
 */
import { createChunks, stringToBase64URL } from '@supabase/ssr';

export interface SessionCookie {
  name: string;
  value: string;
}

export interface SessionCookieKit {
  /** The kit's project: give it to the code under test as NEXT_PUBLIC_SUPABASE_URL. */
  supabaseUrl: string;
  /** Stands in for `fetch`: answers the key-set request; records and refuses (500) anything else. */
  fetch: typeof fetch;
  /** Every URL fetched other than the key set (a test expects none). */
  unexpected: string[];
  /**
   * The cookies @supabase/ssr reads for a session whose access token carries `claims`, valid for
   * the next hour (`iat`/`exp` are set to now). `forged`: signed by another key under the project
   * key's id, so its signature does not verify.
   */
  cookiesFor: (claims: Record<string, unknown>, opts?: { forged?: boolean }) => Promise<SessionCookie[]>;
}

const ES256: EcKeyImportParams & EcdsaParams = { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' };
const ONE_HOUR_SECONDS = 3600;

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCodePoint(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/[=]+$/u, '');
}

function requestUrl(input: Parameters<typeof fetch>[0]): string {
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
}

export async function sessionCookieKit(): Promise<SessionCookieKit> {
  const project = `p${crypto.randomUUID().replaceAll('-', '')}`;
  const supabaseUrl = `https://${project}.supabase.test`;
  const kid = crypto.randomUUID();
  const keys = await crypto.subtle.generateKey(ES256, true, ['sign', 'verify']);
  const forger = await crypto.subtle.generateKey(ES256, false, ['sign', 'verify']);
  const publicJwk = {
    ...(await crypto.subtle.exportKey('jwk', keys.publicKey)),
    kid,
    alg: 'ES256',
    use: 'sig',
  };
  const keySetUrl = `${supabaseUrl}/auth/v1/.well-known/jwks.json`;
  const unexpected: string[] = [];

  const stub: typeof fetch = async (input) => {
    const url = requestUrl(input);
    if (url === keySetUrl) return Response.json({ keys: [publicJwk] });
    unexpected.push(url);
    return new Response('not part of this test', { status: 500 });
  };

  async function sign(claims: Record<string, unknown>, key: CryptoKey): Promise<string> {
    const header = stringToBase64URL(JSON.stringify({ alg: 'ES256', kid, typ: 'JWT' }));
    const payload = stringToBase64URL(JSON.stringify(claims));
    const signature = await crypto.subtle.sign(ES256, key, new TextEncoder().encode(`${header}.${payload}`));
    return `${header}.${payload}.${bytesToBase64Url(new Uint8Array(signature))}`;
  }

  async function cookiesFor(
    claims: Record<string, unknown>,
    opts: { forged?: boolean } = {},
  ): Promise<SessionCookie[]> {
    const now = Math.floor(Date.now() / 1000);
    const exp = now + ONE_HOUR_SECONDS;
    const accessToken = await sign(
      { ...claims, iat: now, exp },
      opts.forged === true ? forger.privateKey : keys.privateKey,
    );
    const session = {
      access_token: accessToken,
      refresh_token: 'synthetic-refresh-token',
      token_type: 'bearer',
      expires_in: ONE_HOUR_SECONDS,
      expires_at: exp,
      user: {
        id: claims.sub,
        aud: claims.aud,
        role: claims.role,
        email: claims.email,
        app_metadata: {},
        user_metadata: {},
        created_at: new Date(now * 1000).toISOString(),
      },
    };
    // The storage key and encoding @supabase/ssr uses by default (sb-<project>-auth-token, base64url).
    return createChunks(`sb-${project}-auth-token`, `base64-${stringToBase64URL(JSON.stringify(session))}`);
  }

  return { supabaseUrl, fetch: stub, unexpected, cookiesFor };
}
