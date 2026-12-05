/**
 * D-111: an MCP client's OAuth access token, put in the web's auth cookie, signs nobody in. Every
 * Server Action (they all reach requireUser through getViewer) and every route handler that asks
 * getSessionUser treats it as signed out, before the session query and before any use-case.
 *
 * The tokens are signed and verified for real (lib/testing/session-cookies.ts: real @supabase/ssr
 * cookies, real getClaims against a key set). Only Next's request stands in, through the steps
 * getSessionCheck already takes (requestSessionSteps): that this is a real request, where its cookies
 * come from (read by the production client), and whether the session row is live (it is: an OAuth
 * client's grant session is a live auth.sessions row).
 *
 * The sharpest cases: recordGrantAction sets a client's Nett scope, so a client granted `read` could
 * otherwise grant itself `read_write`; createAgentTokenAction would mint it a full-access PAT.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isRedirectError } from 'next/dist/client/components/redirect-error';
import { getURLFromRedirectError } from 'next/dist/client/components/redirect';
import {
  OAUTH_CLIENT_ID,
  oauthClientClaims,
  personClaims,
  SIGN_IN_EMAIL,
  SIGN_IN_SESSION_ID,
  SIGN_IN_USER_ID,
} from '../../../../../packages/server/test/support/sign-in-tokens.ts';
import type { SignInSession } from '@nett/server/system.ts';
import { getSessionUser, requestSessionSteps, requireUser } from '@/lib/server/session';
import { supabaseServerWith } from '@/lib/supabase/server';
import { sessionCookieKit } from '@/lib/testing/session-cookies';
import { deviceStatusAction } from './device-status.ts';
import { createAgentTokenAction, recordGrantAction } from './settings.ts';

/** Stands in for writing a cookie: these checks only read them. */
function ignoreCookieWrite(): void {
  // Nothing to keep: a session check that refreshes nothing writes no cookie.
}

/** Request time has come: this is a real request, not a prerender. */
async function requestArrived(): Promise<void> {
  // Resolves at once, as Next's connection() does for a real request.
}

/**
 * Signs this test's requests in with a cookie holding a token with `claims`. Returns the sessions
 * the database was asked about (each with the user it must belong to) and the URLs fetched besides
 * the key set.
 */
async function signInWith(claims: Record<string, unknown>, opts: { forged?: boolean } = {}) {
  const kit = await sessionCookieKit();
  vi.stubGlobal('fetch', kit.fetch);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', kit.supabaseUrl);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_synthetic');
  vi.stubEnv('NETT_UI_FIXTURES', '0');
  const jar = await kit.cookiesFor(claims, opts);
  vi.spyOn(requestSessionSteps, 'requestTime').mockImplementation(requestArrived);
  vi.spyOn(requestSessionSteps, 'claims').mockImplementation(async () =>
    supabaseServerWith({ getAll: () => jar, set: ignoreCookieWrite }).auth.getClaims(),
  );
  const asked: SignInSession[] = [];
  vi.spyOn(requestSessionSteps, 'isActive').mockImplementation(async (session) => {
    asked.push(session);
    return true;
  });
  return { asked, unexpected: kit.unexpected };
}

/** Where the call redirected (Next's redirect() throws), or null when it returned. */
async function redirectOf(call: Promise<unknown>): Promise<string | null> {
  try {
    await call;
    return null;
  } catch (error) {
    if (isRedirectError(error)) return getURLFromRedirectError(error);
    throw error;
  }
}

describe('the web session behind Server Actions and route handlers (D-111)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  describe('an OAuth client’s token in the auth cookie', () => {
    it('cannot set its own Nett scope: recordGrantAction sends it to session-ended, asking nothing', async () => {
      const run = await signInWith(oauthClientClaims());
      const grant = recordGrantAction({
        clientId: OAUTH_CLIENT_ID,
        clientName: 'Agent app',
        scope: 'read_write',
      });
      await expect(redirectOf(grant)).resolves.toBe('/auth/session-ended');
      expect(run.asked).toStrictEqual([]);
      expect(run.unexpected).toStrictEqual([]);
    });

    it('cannot mint a personal access token', async () => {
      const run = await signInWith(oauthClientClaims());
      const token = createAgentTokenAction({ name: 'mine now', scope: 'read_write' });
      await expect(redirectOf(token)).resolves.toBe('/auth/session-ended');
      expect(run.asked).toStrictEqual([]);
    });

    it('cannot read either (a Server Action through load)', async () => {
      const run = await signInWith(oauthClientClaims());
      const status = deviceStatusAction({ deviceId: crypto.randomUUID(), since: new Date().toISOString() });
      await expect(redirectOf(status)).resolves.toBe('/auth/session-ended');
      expect(run.asked).toStrictEqual([]);
    });

    it('is nobody to route handlers and the shell (getSessionUser)', async () => {
      const run = await signInWith(oauthClientClaims());
      await expect(getSessionUser()).resolves.toBeNull();
      expect(run.asked).toStrictEqual([]);
    });
  });

  describe('the same harness with the person’s own sign-in (control)', () => {
    it('signs the person in for actions and route handlers, asking about their session', async () => {
      const run = await signInWith(personClaims());
      const person = { userId: SIGN_IN_USER_ID, email: SIGN_IN_EMAIL, sessionId: SIGN_IN_SESSION_ID };
      await expect(requireUser()).resolves.toStrictEqual(person);
      await expect(getSessionUser()).resolves.toStrictEqual(person);
      const own = { userId: SIGN_IN_USER_ID, sessionId: SIGN_IN_SESSION_ID };
      expect(run.asked).toStrictEqual([own, own]);
      expect(run.unexpected).toStrictEqual([]);
    });

    it('refuses a token whose signature does not verify (the harness really verifies)', async () => {
      const run = await signInWith(personClaims(), { forged: true });
      await expect(getSessionUser()).resolves.toBeNull();
      expect(run.asked).toStrictEqual([]);
    });
  });
});
