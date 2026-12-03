/**
 * J14: the sign-in email's link works in whichever browser opens it, and only for its owner
 * (D-046 as amended).
 *
 * The link is Supabase's own /verify URL (on the free tier its template cannot change). It uses
 * the implicit flow, so /verify sends a session to /auth/continue in the URL fragment and no PKCE
 * verifier is needed: the iPhone's mail app browser, or Safari after asking from the installed
 * app, both work. The page names the account ("Continue as e•••@nett.test"); one tap posts the
 * access token, and the server ends the link's session and signs in with a fresh one.
 *
 * No email is sent: the Admin API mints the same link (generate_link's action_link). Each test runs
 * in a fresh browser context that never asked for anything. The tests pin:
 * - the session the link carried is dead after the tap (history, scanner logs);
 * - a link carrying someone else's session names their account and signs nobody in (login CSRF);
 * - a link a scanner opened first says what happened and what to do;
 * - nett's own page, /auth/confirm, spends nothing on a GET and signs in only at the tap.
 */
import {
  emailActionLink,
  linkSessionUsable,
  linkTokensIn,
  magicLinkTokenHash,
  passwordSession,
} from '../support/admin.ts';
import { e2eEnv } from '../support/env.ts';
import { expect, test } from '../support/fixtures.ts';
import { confirmPath } from '../support/session.ts';

const continueTo = (next: string) => `${e2eEnv.baseUrl}/auth/continue?next=${encodeURIComponent(next)}`;
/** Journey users are e2e-…@nett.test: the button names the account, masked. */
const CONTINUE_AS = /^Continue as e•••@nett\.test$/u;

test('J14 an email link signs in from a browser that never asked for it', async ({ page, makeUser }) => {
  const user = await makeUser('j14');
  const link = await emailActionLink(user, continueTo('/'));
  await page.goto(link);
  await page.waitForURL((url) => url.pathname === '/auth/continue');
  const go = page.getByRole('button', { name: CONTINUE_AS });
  await expect(go).toBeVisible();
  // The session tokens are out of the address bar (compared as a yes/no: a failure never prints them).
  expect(new URL(page.url()).hash === '').toBe(true);
  await go.click();
  await page.waitForURL((url) => url.pathname === '/');
  await expect(page.getByRole('link', { name: 'Home' }).first()).toBeVisible();
});

test('J14 the session in the link dies at the tap: history or a scanner log cannot reuse it', async ({
  page,
  makeUser,
}) => {
  const user = await makeUser('j14-swap');
  const landing = await page.goto(await emailActionLink(user, continueTo('/')));
  // What /verify put in the Location header, as browser history and scanner logs keep it.
  const verify = await landing?.request().redirectedFrom()?.response();
  const tokens = linkTokensIn(verify?.headers().location);
  await page.getByRole('button', { name: CONTINUE_AS }).click();
  await page.waitForURL((url) => url.pathname === '/');
  await expect(page.getByRole('link', { name: 'Home' }).first()).toBeVisible();
  await expect(linkSessionUsable(tokens)).resolves.toStrictEqual({ user: false, refresh: false });
});

test('J14 a link carrying a session someone else chose names their account and signs nobody in', async ({
  page,
  makeUser,
}) => {
  // Login CSRF: someone signs into their own account (here by password, so no email link made the
  // session) and sends a link to /auth/continue carrying it. The tap comes from this site.
  const theirs = await passwordSession(await makeUser('j14-theirs'));
  await page.goto(
    `${e2eEnv.baseUrl}/auth/continue#access_token=${theirs.accessToken}&refresh_token=${theirs.refreshToken}`,
  );
  const go = page.getByRole('button', { name: CONTINUE_AS });
  await expect(go).toBeVisible();
  await go.click();
  await page.waitForURL((url) => url.pathname === '/sign-in');
  await expect(page.getByText(/already used or has expired/u)).toBeVisible();
  // Refused sessions are ended too: the link's tokens are dead.
  await expect(linkSessionUsable(theirs)).resolves.toStrictEqual({ user: false, refresh: false });
});

test('J14 a link a scanner opened first says what happened and what to do', async ({
  page,
  request,
  makeUser,
}) => {
  const user = await makeUser('j14-scanned');
  const link = await emailActionLink(user, continueTo('/'));
  // A mail scanner fetches the link without following it, which spends the one-time token.
  const scanned = await request.get(link, { maxRedirects: 0 });
  expect([302, 303]).toContain(scanned.status());
  await page.goto(link);
  await page.waitForURL((url) => url.pathname === '/sign-in');
  await expect(page.getByText(/already used or has expired/u)).toBeVisible();
  await expect(page.getByText(/Sign in with a passkey, or ask for one new link/u)).toBeVisible();
  await expect(page.getByText(/safari/iu)).toHaveCount(0);
  await expect(page.getByText(/ask for a new link/iu)).toHaveCount(0);
});

test('J14 after an email link, the shell offers a passkey', async ({ page, makeUser }, testInfo) => {
  // Desktop Chromium only: the virtual authenticator (a device that can hold a passkey) is a Chrome
  // DevTools Protocol feature; WebKit (the mobile project) has none.
  test.skip(testInfo.project.name !== 'desktop', 'needs the Chromium virtual authenticator (CDP)');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  const user = await makeUser('j14-passkey');
  await page.goto(await emailActionLink(user, continueTo('/')));
  await page.getByRole('button', { name: CONTINUE_AS }).click();
  await page.waitForURL((url) => url.pathname === '/');
  await expect(page.getByRole('region', { name: 'Sign in faster next time: add a passkey' })).toBeVisible();
});

test('J14 opening /auth/confirm signs nobody in and spends nothing until the tap', async ({
  page,
  request,
  makeUser,
}) => {
  const user = await makeUser('j14-confirm');
  const path = confirmPath(await magicLinkTokenHash(user));
  // A scanner, or a link someone else sent: a GET alone must neither sign in nor use the token up.
  const fetched = await request.get(path, { maxRedirects: 0 });
  expect({
    status: fetched.status(),
    session: fetched
      .headersArray()
      .some((h) => h.name.toLowerCase() === 'set-cookie' && /-auth-token/u.test(h.value)),
  }).toStrictEqual({ status: 200, session: false });
  await page.goto(path);
  const go = page.getByRole('button', { name: CONTINUE_AS });
  await expect(go).toBeVisible();
  await go.click();
  await page.waitForURL((url) => url.pathname === '/');
  await expect(page.getByRole('link', { name: 'Home' }).first()).toBeVisible();
});
