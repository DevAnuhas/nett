/**
 * A tab left open after the account was deleted (or signed out) in another tab holds no session
 * cookies any more: they went with the other tab's sign-out (D-107). Its next page load goes to
 * sign-in, as any signed-out browser's. Its next Server Action call must too, cleanly. A 307 made
 * the browser's fetch post the action again to /sign-in, where Next forwards it to the page that
 * owns the action, meets this redirect again, and answers the action client with something it
 * cannot read ("An unexpected response was received from the server"): the error page. So the
 * proxy answers an action call the way Next answers an action that redirected: `x-action-redirect`
 * and no Location, and the client loads the sign-in page in place of the tab's page.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { personClaims } from '../../../packages/server/test/support/sign-in-tokens.ts';
import { sessionCookieKit } from '@/lib/testing/session-cookies';
import { proxy } from './proxy.ts';

const SITE = 'https://nett.example';
const ACTION_HEADERS = { 'next-action': 'a1b2c3', 'content-type': 'text/plain;charset=UTF-8' };

/** Runs the proxy for one request, with the session cookies for `claims`, or none. */
async function through(
  claims: Record<string, unknown> | null,
  path: string,
  init: { method?: string; headers?: Record<string, string> } = {},
) {
  const kit = await sessionCookieKit();
  vi.stubGlobal('fetch', kit.fetch);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', kit.supabaseUrl);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_synthetic');
  vi.stubEnv('NETT_UI_FIXTURES', '0');
  const cookies = claims === null ? [] : await kit.cookiesFor(claims);
  const cookie = cookies.map(({ name, value }) => `${name}=${value}`).join('; ');
  const response = await proxy(
    new NextRequest(`${SITE}${path}`, {
      method: init.method ?? 'GET',
      headers: { ...init.headers, ...(cookie === '' ? {} : { cookie }) },
    }),
  );
  return {
    status: response.status,
    location: response.headers.get('location'),
    actionRedirect: response.headers.get('x-action-redirect'),
    unexpected: kit.unexpected,
  };
}

describe('the proxy, for a tab whose session went in another tab', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('answers a Server Action call with a whole-page move to sign-in, never a redirect the action client cannot read', async () => {
    await expect(
      through(null, '/settings', { method: 'POST', headers: ACTION_HEADERS }),
    ).resolves.toStrictEqual({
      status: 200,
      location: null,
      actionRedirect: '/sign-in?next=%2Fsettings;replace',
      unexpected: [],
    });
  });

  it('keeps the page’s query in the way back, as for a page load', async () => {
    const call = await through(null, '/timeline?t=sample', { method: 'POST', headers: ACTION_HEADERS });
    expect(call.actionRedirect).toBe('/sign-in?next=%2Ftimeline%3Ft%3Dsample;replace');
  });

  it('still sends a page load to sign-in with a redirect', async () => {
    await expect(through(null, '/settings')).resolves.toStrictEqual({
      status: 307,
      location: `${SITE}/sign-in?next=%2Fsettings`,
      actionRedirect: null,
      unexpected: [],
    });
  });

  it('lets a signed-in person’s Server Action call through', async () => {
    await expect(
      through(personClaims(), '/settings', { method: 'POST', headers: ACTION_HEADERS }),
    ).resolves.toStrictEqual({ status: 200, location: null, actionRedirect: null, unexpected: [] });
  });

  it('lets a signed-out Server Action call on a public page through (signing in is one)', async () => {
    const call = await through(null, '/sign-in', { method: 'POST', headers: ACTION_HEADERS });
    expect([call.location, call.actionRedirect]).toStrictEqual([null, null]);
  });
});
