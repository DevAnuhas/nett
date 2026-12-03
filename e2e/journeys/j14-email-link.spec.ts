/**
 * J14: the sign-in email's link works in whichever browser opens it, and only for its owner
 * (D-046 as amended).
 *
 * The link is Supabase's own /verify URL (on the free tier its template cannot change). It uses
 * the implicit flow, so /verify sends a session to /auth/continue in the URL fragment and no PKCE
 * verifier is needed: the iPhone's mail app browser, or Safari after asking from the installed
 * app, both work. The page names the account in full ("Continue as e2e-…@nett.test"); one tap posts the
 * access token, and the server ends the link's session and signs in with a fresh one.
 *
 * No email is sent: the Admin API mints the same link (generate_link's action_link). Each test runs
 * in a fresh browser context that never asked for anything. The tests pin:
 * - the session the link carried is dead after the tap (history, scanner logs);
 * - a link carrying someone else's session names their full address (login CSRF: the person can
 *   refuse it), and one an email link did not make minutes ago signs nobody in;
 * - a link a scanner opened first says what happened and what to do;
 * - the retired /auth/confirm answers every token hash alike and spends nothing.
 */
import {
  emailActionLink,
  linkSessionUsable,
  linkTokensIn,
  magicLinkTokenHash,
  passwordSession,
  tokenHashVerifies,
} from '../support/admin.ts';
import { e2eEnv } from '../support/env.ts';
import { expect, test } from '../support/fixtures.ts';
import { sessionTokensIn, signIn, useSessionTokens } from '../support/session.ts';

const continueTo = (next: string) => `${e2eEnv.baseUrl}/auth/continue?next=${encodeURIComponent(next)}`;
/** The button names the account the tap signs into, in full (login CSRF: the person can refuse it). */
const continueAs = (email: string) => ({ name: `Continue as ${email}`, exact: true });

test('J14 an email link signs in from a browser that never asked for it', async ({ page, makeUser }) => {
  const user = await makeUser('j14');
  const link = await emailActionLink(user, continueTo('/'));
  await page.goto(link);
  await page.waitForURL((url) => url.pathname === '/auth/continue');
  const go = page.getByRole('button', continueAs(user.email));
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
  await page.getByRole('button', continueAs(user.email)).click();
  await page.waitForURL((url) => url.pathname === '/');
  await expect(page.getByRole('link', { name: 'Home' }).first()).toBeVisible();
  await expect(linkSessionUsable(tokens)).resolves.toStrictEqual({ user: false, refresh: false });
});

test("J14 a link carrying someone else's password session names their address and signs nobody in", async ({
  page,
  makeUser,
}) => {
  // Login CSRF: someone signs into their own account (here by password, so no email link made the
  // session) and sends a link to /auth/continue carrying it. The tap comes from this site.
  const attacker = await makeUser('j14-theirs');
  const theirs = await passwordSession(attacker);
  await page.goto(
    `${e2eEnv.baseUrl}/auth/continue#access_token=${theirs.accessToken}&refresh_token=${theirs.refreshToken}`,
  );
  const go = page.getByRole('button', continueAs(attacker.email));
  await expect(go).toBeVisible();
  await go.click();
  await page.waitForURL((url) => url.pathname === '/sign-in');
  await expect(page.getByText(/already used or has expired/u)).toBeVisible();
  // Refused sessions are ended too: the link's tokens are dead.
  await expect(linkSessionUsable(theirs)).resolves.toStrictEqual({ user: false, refresh: false });
});

test("J14 a link carrying someone else's fresh email-link session shows their full address before any tap", async ({
  page,
  request,
  makeUser,
}) => {
  // The case the server cannot refuse: an attacker opens a sign-in link for their own account and
  // passes on the session /verify hands out. Naming the account in full is what lets the person
  // see it is not theirs and close the page; this test claims only that.
  const attacker = await makeUser('j14-fresh-theirs');
  const minted = await request.get(await emailActionLink(attacker, continueTo('/')), { maxRedirects: 0 });
  const theirs = linkTokensIn(minted.headers().location);
  await page.goto(
    `${e2eEnv.baseUrl}/auth/continue#access_token=${theirs.accessToken}&refresh_token=${theirs.refreshToken}`,
  );
  await expect(page.getByRole('button', { name: /^Continue as /u })).toHaveText(
    `Continue as ${attacker.email}`,
  );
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
  await page.getByRole('button', continueAs(user.email)).click();
  await page.waitForURL((url) => url.pathname === '/');
  await expect(page.getByRole('region', { name: 'Sign in faster next time: add a passkey' })).toBeVisible();
});

test('J14 /auth/confirm is retired: a GET answers every token hash alike, signs nobody in, spends nothing', async ({
  request,
  makeUser,
}) => {
  // It used to name the account for a live hash: with the hash sha224(email + 6 digits), that
  // was an oracle for guessing a live link (review-6). Now it verifies nothing and says nothing.
  const user = await makeUser('j14-confirm');
  const live = await magicLinkTokenHash(user);
  const answers = await Promise.all(
    [live, 'f'.repeat(56), ''].map(async (hash) => {
      const res = await request.get(
        `/auth/confirm?token_hash=${hash}&type=magiclink&next=${encodeURIComponent('/plan')}`,
        { maxRedirects: 0 },
      );
      return {
        status: res.status(),
        location: res.headers().location ?? null,
        session: res
          .headersArray()
          .some((h) => h.name.toLowerCase() === 'set-cookie' && /-auth-token/u.test(h.value)),
        body: await res.text(),
      };
    }),
  );
  const signInPlan = {
    status: 307,
    location: `${e2eEnv.baseUrl}/sign-in?next=%2Fplan`,
    session: false,
    body: '',
  };
  expect(answers).toStrictEqual([signInPlan, signInPlan, signInPlan]);
  // Not used up: Auth still verifies the token.
  await expect(tokenHashVerifies(live)).resolves.toBe(true);
});

test("J14 the link's access token, copied into a cookie after the tap, opens nothing", async ({
  page,
  browser,
  makeUser,
}) => {
  // The tap ended the link's session, but its access token stays a valid JWT for up to an hour,
  // and a signature check alone (getClaims) would accept it. The server must ask whether the
  // session still exists.
  const user = await makeUser('j14-copied');
  const landing = await page.goto(await emailActionLink(user, continueTo('/')));
  const tokens = linkTokensIn((await landing?.request().redirectedFrom()?.response())?.headers().location);
  await page.getByRole('button', continueAs(user.email)).click();
  await page.waitForURL((url) => url.pathname === '/');
  const copied = await browser.newContext();
  await useSessionTokens(copied, tokens);
  const other = await copied.newPage();
  await other.goto('/settings');
  await other.waitForURL((url) => url.pathname === '/sign-in');
  // And it stays there: the dead session's cookies were cleared, so the proxy no longer bounces it.
  await expect(other.getByRole('button', { name: 'Sign in with a passkey' })).toBeVisible();
  await copied.close();
});

test('J14 a session cookie copied before Sign out opens nothing after it', async ({
  page,
  browser,
  makeUser,
}) => {
  const user = await makeUser('j14-signed-out');
  await signIn(page, user, '/settings');
  const before = await sessionTokensIn(page.context());
  await page.getByRole('region', { name: 'Sign out' }).getByRole('button', { name: 'Sign out' }).click();
  await page.waitForURL((url) => url.pathname === '/sign-in');
  const copied = await browser.newContext();
  await useSessionTokens(copied, before);
  const other = await copied.newPage();
  await other.goto('/settings');
  await other.waitForURL((url) => url.pathname === '/sign-in');
  // And it stays there: the dead session's cookies were cleared, so the proxy no longer bounces it.
  await expect(other.getByRole('button', { name: 'Sign in with a passkey' })).toBeVisible();
  await copied.close();
});

test('J14 the signed-out redirect leaves a live session alone', async ({ page, makeUser }) => {
  // /auth/session-ended clears a dead session's cookies; a link to it must not sign anyone out.
  const user = await makeUser('j14-alive');
  await signIn(page, user);
  await page.goto('/auth/session-ended');
  await page.waitForURL((url) => url.pathname === '/');
  await page.goto('/settings');
  await expect(page.getByRole('region', { name: 'Sign out' })).toBeVisible();
});
