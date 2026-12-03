import type { BrowserContext, Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { emailActionLink } from './admin.ts';
import type { E2eUser, LinkTokens } from './admin.ts';
import { e2eEnv } from './env.ts';

/**
 * Signs in the way a real sign-in email does (D-046 as amended): the Admin API mints the email's
 * own link (Supabase's /verify, no email sent), the browser opens it, /verify hands the session to
 * /auth/continue, and one tap on "Continue as …" swaps it for a fresh one.
 */
export async function signIn(page: Page, user: E2eUser, next = '/'): Promise<void> {
  await page.goto(
    await emailActionLink(user, `${e2eEnv.baseUrl}/auth/continue?next=${encodeURIComponent(next)}`),
  );
  const go = page.getByRole('button', { name: `Continue as ${user.email}`, exact: true });
  await expect(go).toBeVisible();
  await go.click();
  await page.waitForURL((url) => !url.pathname.startsWith('/auth') && !url.pathname.startsWith('/sign-in'));
}

/** The cookie @supabase/ssr keeps the session in: sb-<project ref>-auth-token. */
function authCookieName(): string {
  return `sb-${new URL(e2eEnv.supabaseUrl).hostname.split('.')[0]}-auth-token`;
}

/** The session tokens this browser's cookie holds (what anyone copying the cookie would get). */
export async function sessionTokensIn(context: BrowserContext): Promise<LinkTokens> {
  const prefix = authCookieName();
  const parts = (await context.cookies())
    .filter((c) => c.name === prefix || c.name.startsWith(`${prefix}.`))
    .toSorted((a, b) => a.name.localeCompare(b.name));
  const raw = parts.map((c) => c.value).join('');
  const session: unknown = JSON.parse(Buffer.from(raw.replace(/^base64-/u, ''), 'base64url').toString());
  const accessToken: unknown =
    typeof session === 'object' && session !== null ? Reflect.get(session, 'access_token') : null;
  const refreshToken: unknown =
    typeof session === 'object' && session !== null ? Reflect.get(session, 'refresh_token') : null;
  if (typeof accessToken !== 'string' || typeof refreshToken !== 'string') {
    throw new TypeError('no session cookie');
  }
  return { accessToken, refreshToken };
}

/**
 * Puts `tokens` in this browser's session cookie, as someone who copied them from a URL, history or
 * another browser would. The access token is still unexpired, so only a server that asks whether
 * its session exists can tell it was ended.
 */
export async function useSessionTokens(context: BrowserContext, tokens: LinkTokens): Promise<void> {
  const claims: unknown = JSON.parse(
    Buffer.from(tokens.accessToken.split('.')[1] ?? '', 'base64url').toString(),
  );
  const exp: unknown = typeof claims === 'object' && claims !== null ? Reflect.get(claims, 'exp') : null;
  if (typeof exp !== 'number') throw new TypeError('access token has no exp');
  const session = {
    access_token: tokens.accessToken,
    refresh_token: tokens.refreshToken,
    token_type: 'bearer',
    expires_at: exp,
    expires_in: exp - Math.floor(Date.now() / 1000),
  };
  const value = `base64-${Buffer.from(JSON.stringify(session)).toString('base64url')}`;
  await context.addCookies([{ name: authCookieName(), value, url: e2eEnv.baseUrl }]);
}
