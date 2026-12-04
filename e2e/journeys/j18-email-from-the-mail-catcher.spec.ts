/**
 * J18: sign-in email as the custom-SMTP templates send it (D-101, D-102), read from the local stack's
 * mail catcher like an inbox. Local only (E2E_MAIL_CATCHER_URL): an environment gate, as J11's, never
 * a skip to get green. Production's mail goes to real inboxes, so the post-deploy run leaves it off.
 *
 * - "Email me a code" sends the email; its code, typed, signs in (a new address gets the first
 *   sign-in email, an existing one the sign-in email).
 * - The email's link goes to Nett's own /auth/confirm. A mail scanner's GET, a HEAD and a prefetch
 *   spend nothing and learn nothing (a live and a made-up hash get the same page); only the tap
 *   verifies, and "Continue as <address>" signs in through the usual swap. On either host.
 * - A used link, or one a newer email replaced (GoTrue's answer for an expired one too), ends on
 *   sign-in with the words for a spent link; a link that is not ours gets there without a tap.
 * - After a code sign-in the shell offers a passkey; where the browser cannot use this address's
 *   passkeys (D-104), it does not, and a passkey sign-in says why.
 */
import type { Page } from '@playwright/test';
import { gotoApp } from '../support/app.ts';
import { e2eEnv } from '../support/env.ts';
import { expect, test } from '../support/fixtures.ts';
import { emailTo } from '../support/mail.ts';

test.skip(
  e2eEnv.mailCatcherUrl === null || !e2eEnv.emailCodes,
  'needs the local mail catcher and email codes on (E2E_MAIL_CATCHER_URL, E2E_EMAIL_CODES): never production',
);

const continueAs = (email: string) => ({ name: `Continue as ${email}`, exact: true });

async function askForCode(page: Page, email: string, origin = e2eEnv.baseUrl): Promise<void> {
  await gotoApp(page, `${origin}/sign-in`);
  await page.getByRole('textbox', { name: 'Email' }).fill(email);
  await page.getByRole('button', { name: 'Email me a code' }).click();
  await expect(page.getByRole('textbox', { name: 'Code' })).toBeVisible();
}

async function expectHome(page: Page): Promise<void> {
  await page.waitForURL((url) => url.pathname === '/');
  await expect(page.getByRole('link', { name: 'Home' }).first()).toBeVisible();
}

/** The same link on another host of this app (as the email would read with that Site URL). */
function onHost(link: string, origin: string): string {
  const url = new URL(link);
  return `${origin}${url.pathname}${url.search}`;
}

/** Stands in for a browser without Related Origin Requests (Firefox today): it says it cannot. */
async function withoutRelatedOrigins(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Object.defineProperty(PublicKeyCredential, 'getClientCapabilities', {
      value: async () => ({ relatedOrigins: false }),
    });
  });
}

async function addPlatformAuthenticator(page: Page): Promise<void> {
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
}

test('J18 a new address signs in with the code from its first email', async ({ page, freshAddress }) => {
  const email = freshAddress('j18-new');
  await askForCode(page, email);
  const mail = await emailTo(email);
  expect({ subject: mail.subject.replace(mail.code, 'CODE'), from: mail.fromName }).toStrictEqual({
    subject: 'CODE is your Nett code',
    from: 'Nett',
  });
  await page.getByRole('textbox', { name: 'Code' }).pressSequentially(mail.code);
  await expectHome(page);
});

test('J18 the link spends nothing on a GET, HEAD or prefetch; a tap and "Continue as" sign in', async ({
  page,
  request,
  makeUser,
}) => {
  const user = await makeUser('j18-link');
  await askForCode(page, user.email);
  const mail = await emailTo(user.email);
  expect(mail.subject).toBe(`${mail.code} is your Nett sign-in code`);
  const link = String(mail.link);
  const url = new URL(link);
  expect([
    url.pathname,
    url.searchParams.get('type'),
    url.searchParams.get('token_hash')?.length,
  ]).toStrictEqual(['/auth/confirm', 'email', 56]);
  // What a mail scanner, a link preview and a router prefetch do. None may spend the token, and a
  // live hash must get exactly what a made-up one gets (no oracle).
  const made = onHost(link, e2eEnv.baseUrl).replace(/token_hash=[0-9a-f]+/u, `token_hash=${'f'.repeat(56)}`);
  const visits = await Promise.all([
    request.get(link, { maxRedirects: 0 }),
    request.get(made, { maxRedirects: 0 }),
    request.head(link, { maxRedirects: 0 }),
    request.get(link, {
      maxRedirects: 0,
      headers: { RSC: '1', 'Next-Router-Prefetch': '1', 'Sec-Purpose': 'prefetch' },
    }),
  ]);
  const cookies = visits.map((v) =>
    v.headersArray().some((h) => /set-cookie/iu.test(h.name) && /auth-token/u.test(h.value)),
  );
  expect({
    statuses: visits.map((v) => v.status()),
    cookies,
    sameBody: (await visits[0]?.text()) === (await visits[1]?.text()),
  }).toStrictEqual({
    statuses: [200, 200, 200, 200],
    cookies: [false, false, false, false],
    sameBody: true,
  });
  // The person opens it: nothing happens until the tap.
  await page.context().clearCookies();
  await page.goto(link);
  await expect(page.getByRole('heading', { name: 'Continue to Nett' })).toBeVisible();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByRole('button', continueAs(user.email)).click();
  await expectHome(page);
});

test('J18 the link works the same on the other host of this app', async ({ page, makeUser }) => {
  // One build serves both production domains (D-103): 127.0.0.1 stands in for the second.
  const other = e2eEnv.baseUrl.replace('localhost', '127.0.0.1');
  const user = await makeUser('j18-host');
  await askForCode(page, user.email);
  const link = onHost(String((await emailTo(user.email)).link), other);
  await page.context().clearCookies();
  await page.goto(link);
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByRole('button', continueAs(user.email)).click();
  await page.waitForURL((url) => url.origin === other && url.pathname === '/');
  await expect(page.getByRole('link', { name: 'Home' }).first()).toBeVisible();
});

test('J18 a used link, or one a newer email replaced, says it was used or has expired', async ({
  page,
  browser,
  makeUser,
}) => {
  const user = await makeUser('j18-spent');
  await askForCode(page, user.email);
  const first = String((await emailTo(user.email)).link);
  // A newer email replaces the first one's token: GoTrue answers it as it answers an expired one.
  await askForCode(page, user.email);
  const second = String((await emailTo(user.email, 2)).link);
  expect(second).not.toBe(first);
  const spentWords = /already used or has expired/u;
  const stale = await browser.newContext();
  const old = await stale.newPage();
  await old.goto(first);
  await old.getByRole('button', { name: 'Continue', exact: true }).click();
  await old.waitForURL(
    (url) => url.pathname === '/sign-in' && url.searchParams.get('error') === 'link-spent',
  );
  await expect(old.getByText(spentWords)).toBeVisible();
  // The live one signs in, then is used up.
  await page.context().clearCookies();
  await page.goto(second);
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByRole('button', continueAs(user.email)).click();
  await expectHome(page);
  await old.goto(second);
  await old.getByRole('button', { name: 'Continue', exact: true }).click();
  await old.waitForURL((url) => url.searchParams.get('error') === 'link-spent');
  await expect(old.getByText(spentWords)).toBeVisible();
  await stale.close();
});

test('J18 a link that is not one of ours goes to sign-in without a tap or a call to Auth', async ({
  page,
}) => {
  await page.goto('/auth/confirm?token_hash=123456&type=email');
  await page.waitForURL(
    (url) => url.pathname === '/sign-in' && url.searchParams.get('error') === 'link-spent',
  );
  await expect(page.getByText(/already used or has expired/u)).toBeVisible();
});

test('J18 after a code sign-in, the shell offers a passkey', async ({ page, makeUser }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'needs the Chromium virtual authenticator (CDP)');
  await addPlatformAuthenticator(page);
  const user = await makeUser('j18-offer');
  await askForCode(page, user.email);
  await page.getByRole('textbox', { name: 'Code' }).pressSequentially((await emailTo(user.email)).code);
  await expectHome(page);
  await expect(page.getByRole('region', { name: 'Sign in faster next time: add a passkey' })).toBeVisible();
});

test("J18 where this browser can't use the address's passkeys, nothing offers one and sign-in says why", async ({
  page,
  makeUser,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'needs the Chromium virtual authenticator (CDP)');
  // 127.0.0.1 is outside the RP ID (localhost), as nettledger.com is outside nett-ledger.vercel.app.
  const other = e2eEnv.baseUrl.replace('localhost', '127.0.0.1');
  await withoutRelatedOrigins(page);
  await addPlatformAuthenticator(page);
  await gotoApp(page, `${other}/sign-in`);
  await page.getByRole('button', { name: 'Sign in with a passkey' }).click();
  await expect(
    page.getByRole('alert').filter({ hasText: /can't use your passkey at this address/u }),
  ).toBeVisible();
  const user = await makeUser('j18-elsewhere');
  await askForCode(page, user.email, other);
  await page.getByRole('textbox', { name: 'Code' }).pressSequentially((await emailTo(user.email)).code);
  await page.waitForURL((url) => url.origin === other && url.pathname === '/');
  await expect(page.getByRole('link', { name: 'Home' }).first()).toBeVisible();
  await expect(page.getByRole('region', { name: 'Sign in faster next time: add a passkey' })).toHaveCount(0);
});
