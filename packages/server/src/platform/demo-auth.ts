/**
 * Signing visitors into the shared demo workspace (ARCHITECTURE.md §8.1). The server mints the
 * session itself: an Admin one-time link for the demo email, verified at once on the server. No
 * password is involved, so nothing a visitor changes in the demo account (password, factors,
 * passkeys) can lock others out, and the nightly reset puts the account back anyway.
 *
 * The minted token is only handed over when the user it belongs to is the demo workspace
 * (profiles.is_demo): a misconfigured DEMO_USER_EMAIL can never sign visitors into a real account.
 */
import { audited, maybeOne, withUser } from '../db.ts';
import type { Actor, Sql } from '../db.ts';
import { NettError } from '../errors.ts';
import type { AuthAdmin } from './auth-admin.ts';
import { isUuid } from './validate.ts';

export interface DemoSignIn {
  tokenHash: string;
  /** The `verifyOtp` type for the token: always a magic link to an existing account. */
  type: 'magiclink';
}

/** Whom a demo sign-in is audited as, and under which action: the web's unless the caller says. */
export interface DemoSignInAudit {
  action: 'web.demo_sign_in' | 'app.demo_sign_in';
  /** The actor for the account the sign-in was minted for. */
  actor: (userId: string) => Actor;
}

function signInActor(userId: string): Actor {
  return { type: 'web', userId, id: 'demo-sign-in', label: 'Demo sign-in' };
}

const WEB_DEMO_SIGN_IN: DemoSignInAudit = { action: 'web.demo_sign_in', actor: signInActor };

/**
 * A one-time sign-in for the demo workspace, or permission_denied when `email` is not the demo.
 * Audited as the web's sign-in unless `audit` names another caller (the app API's).
 */
export async function demoSignIn(
  sql: Sql,
  admin: Pick<AuthAdmin, 'mintSignIn'>,
  email: string,
  audit: DemoSignInAudit = WEB_DEMO_SIGN_IN,
): Promise<DemoSignIn> {
  const minted = await admin.mintSignIn(email);
  // 'signup' means GoTrue just created the account: it cannot be the seeded demo.
  if (minted.verificationType !== 'magiclink') {
    throw new NettError('permission_denied', 'the demo workspace is not set up');
  }
  await audited(sql, audit.actor(minted.userId), { action: audit.action, readOnly: true }, async ({ tx }) => {
    const profile = maybeOne(await tx<{ is_demo: boolean }[]>`select is_demo from nett.profiles`);
    if (profile?.is_demo !== true) throw new NettError('permission_denied', 'not the demo workspace');
  });
  return { tokenHash: minted.tokenHash, type: 'magiclink' };
}

/**
 * Whether this account is the shared demo workspace (profiles.is_demo), read as the user through
 * RLS. Email-link sign-in refuses the demo: anyone can hold a fresh demo session ("Explore the
 * demo"), so its tokens must never sign another browser in. No profile: not the demo.
 */
export async function isDemoWorkspace(sql: Sql, userId: string): Promise<boolean> {
  if (!isUuid(userId)) throw new RangeError('isDemoWorkspace: invalid user id');
  const actor: Actor = { type: 'web', userId, id: 'email-link', label: 'Email link sign-in' };
  return withUser(
    sql,
    actor,
    async ({ tx }) => {
      const profile = maybeOne(await tx<{ is_demo: boolean }[]>`select is_demo from nett.profiles`);
      return profile?.is_demo === true;
    },
    { readOnly: true },
  );
}
