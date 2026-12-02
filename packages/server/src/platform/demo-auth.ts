/**
 * Signing visitors into the shared demo workspace (ARCHITECTURE.md §8.1). The server mints the
 * session itself: an Admin one-time link for the demo email, verified at once on the server. No
 * password is involved, so nothing a visitor changes in the demo account (password, factors,
 * passkeys) can lock others out, and the nightly reset puts the account back anyway.
 *
 * The minted token is only handed over when the user it belongs to is the demo workspace
 * (profiles.is_demo): a misconfigured DEMO_USER_EMAIL can never sign visitors into a real account.
 */
import { audited, maybeOne } from '../db.ts';
import type { Actor, Sql } from '../db.ts';
import { NettError } from '../errors.ts';
import type { AuthAdmin } from './auth-admin.ts';

export interface DemoSignIn {
  tokenHash: string;
  /** The `verifyOtp` type for the token: always a magic link to an existing account. */
  type: 'magiclink';
}

function signInActor(userId: string): Actor {
  return { type: 'web', userId, id: 'demo-sign-in', label: 'Demo sign-in' };
}

/** A one-time sign-in for the demo workspace, or permission_denied when `email` is not the demo. */
export async function demoSignIn(
  sql: Sql,
  admin: Pick<AuthAdmin, 'mintSignIn'>,
  email: string,
): Promise<DemoSignIn> {
  const minted = await admin.mintSignIn(email);
  // 'signup' means GoTrue just created the account: it cannot be the seeded demo.
  if (minted.verificationType !== 'magiclink') {
    throw new NettError('permission_denied', 'the demo workspace is not set up');
  }
  await audited(
    sql,
    signInActor(minted.userId),
    { action: 'web.demo_sign_in', readOnly: true },
    async ({ tx }) => {
      const profile = maybeOne(await tx<{ is_demo: boolean }[]>`select is_demo from nett.profiles`);
      if (profile?.is_demo !== true) throw new NettError('permission_denied', 'not the demo workspace');
    },
  );
  return { tokenHash: minted.tokenHash, type: 'magiclink' };
}
