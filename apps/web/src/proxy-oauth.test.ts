/**
 * D-111: the proxy (the optimistic sign-in redirect in front of every page and Server Action) counts
 * an MCP client's OAuth access token in the auth cookie as signed out, like the session check does.
 * Otherwise it would let the token through to pages, and keep a browser holding it away from
 * /sign-in. Tokens are signed and verified for real (lib/testing/session-cookies.ts); only the key
 * set's fetch stands in.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import {
  oauthClientClaims,
  oauthIdTokenClaims,
  personClaims,
} from '../../../packages/server/test/support/sign-in-tokens.ts';
import { sessionCookieKit } from '@/lib/testing/session-cookies';
import { proxy } from './proxy.ts';

const SITE = 'https://nett.example';

/** Runs the proxy for one request carrying a session cookie whose token has `claims`. */
async function through(
  claims: Record<string, unknown>,
  path: string,
  init: { method?: string; headers?: Record<string, string> } = {},
) {
  const kit = await sessionCookieKit();
  vi.stubGlobal('fetch', kit.fetch);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', kit.supabaseUrl);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_synthetic');
  vi.stubEnv('NETT_UI_FIXTURES', '0');
  const cookies = await kit.cookiesFor(claims);
  const cookie = cookies.map(({ name, value }) => `${name}=${value}`).join('; ');
  const response = await proxy(
    new NextRequest(`${SITE}${path}`, { method: init.method ?? 'GET', headers: { ...init.headers, cookie } }),
  );
  return {
    location: response.headers.get('location'),
    actionRedirect: response.headers.get('x-action-redirect'),
    unexpected: kit.unexpected,
  };
}

describe('the proxy and who is signed in (D-111)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  describe('with an OAuth client’s token in the auth cookie', () => {
    it('sends a page request to sign-in', async () => {
      await expect(through(oauthClientClaims(), '/settings')).resolves.toStrictEqual({
        location: `${SITE}/sign-in?next=%2Fsettings`,
        actionRedirect: null,
        unexpected: [],
      });
    });

    it('sends a Server Action call (a POST to the page) to sign-in before it runs', async () => {
      const call = await through(oauthClientClaims(), '/settings', {
        method: 'POST',
        headers: { 'next-action': 'a1b2c3', 'content-type': 'text/plain;charset=UTF-8' },
      });
      // As an action client reads it (proxy-signed-out.test.ts): the whole page moves to sign-in.
      expect([call.location, call.actionRedirect]).toStrictEqual([null, '/sign-in?next=%2Fsettings;replace']);
    });

    it('also sends the OAuth token response’s id_token to sign-in (getClaims accepts its signature)', async () => {
      await expect(through(oauthIdTokenClaims(), '/settings')).resolves.toStrictEqual({
        location: `${SITE}/sign-in?next=%2Fsettings`,
        actionRedirect: null,
        unexpected: [],
      });
    });

    it('lets the browser reach /sign-in (no bounce home, no loop)', async () => {
      await expect(through(oauthClientClaims(), '/sign-in')).resolves.toStrictEqual({
        location: null,
        actionRedirect: null,
        unexpected: [],
      });
    });
  });

  describe('with the person’s own sign-in (control)', () => {
    it('lets the page through', async () => {
      await expect(through(personClaims(), '/settings')).resolves.toStrictEqual({
        location: null,
        actionRedirect: null,
        unexpected: [],
      });
    });

    it('sends a signed-in person away from /sign-in', async () => {
      await expect(through(personClaims(), '/sign-in')).resolves.toStrictEqual({
        location: `${SITE}/`,
        actionRedirect: null,
        unexpected: [],
      });
    });
  });
});
