'use server';
/**
 * Sign-in by emailed 6-digit code (the link in the same email lands on /auth/confirm, whose tap is
 * lib/actions/confirm-link.ts, or on /auth/continue from Supabase's own /verify before the
 * templates change), the demo workspace, and the passkey offer after a code sign-in. Passkey sign-in itself runs in
 * the browser (sign-in form). Codes are verified here, so the session cookies are set on this
 * origin: it works inside the installed PWA with no hop through Safari.
 */
import { redirect } from 'next/navigation';
import { demoConfigured, serverEnv, uiFixturesEnabled } from '@/env';
import { clearPasskeyOffer } from '@/lib/auth/passkey-offer-server';
import { safeNextPath } from '@/lib/auth/paths';
import { sendSignInCode } from '@/lib/auth/send-code';
import type { CodeRequestState } from '@/lib/auth/send-code';
import { verifySignInCode } from '@/lib/auth/verify-code';
import type { CodeCheckState } from '@/lib/auth/verify-code';
import { createSupabaseServer } from '@/lib/supabase/server';
import { getSql, keepAlive } from '@/lib/server/db';
import { createAuthAdmin } from '@nett/server/platform/auth-admin.ts';
import { demoSignIn } from '@nett/server/platform/demo-auth.ts';

export type { CodeCheckState } from '@/lib/auth/verify-code';
export type { CodeRequestState } from '@/lib/auth/send-code';

function formText(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === 'string' ? value.trim() : '';
}

/** "Email me a code" and "Send a new code". */
export async function sendSignInCodeAction(
  _previous: CodeRequestState,
  formData: FormData,
): Promise<CodeRequestState> {
  return sendSignInCode(formText(formData, 'email'), safeNextPath(formText(formData, 'next')));
}

/** Checks the code; once signed in, goes to `next` with the session cookies set. */
export async function verifySignInCodeAction(
  _previous: CodeCheckState,
  formData: FormData,
): Promise<CodeCheckState> {
  const checked = await verifySignInCode(formText(formData, 'email'), formText(formData, 'code'));
  if (checked.status !== 'signed_in') return checked;
  return redirect(safeNextPath(formText(formData, 'next')));
}

/** "Not now", or a passkey added: the offer goes away for this session. */
export async function dismissPasskeyOfferAction(): Promise<void> {
  await clearPasskeyOffer();
}

/**
 * One attempt at a demo session: mint a one-time link for the demo account (only if it is the demo
 * workspace) and verify it at once, which sets the session cookies. True when signed in.
 */
async function mintDemoSession(email: string): Promise<boolean> {
  const env = serverEnv();
  const admin = createAuthAdmin({ url: env.NEXT_PUBLIC_SUPABASE_URL, secretKey: env.SUPABASE_SECRET_KEY });
  const minted = await keepAlive(demoSignIn(getSql(), admin, email)).catch(() => null);
  if (minted === null) return false;
  const supabase = await createSupabaseServer();
  const { error } = await supabase.auth.verifyOtp({ token_hash: minted.tokenHash, type: minted.type });
  return error === null;
}

/**
 * Signs into the shared demo workspace (invented data, reset nightly). The server mints the
 * session; no password is involved. The account holds one magic-link token at a time, so a
 * visitor whose token another visitor's sign-in replaced in between gets one more attempt.
 */
export async function signInDemoAction(): Promise<never> {
  if (uiFixturesEnabled()) redirect('/');
  if (!demoConfigured()) redirect('/sign-in');
  const email = serverEnv().DEMO_USER_EMAIL;
  if (email === undefined) redirect('/sign-in');
  const signedIn = (await mintDemoSession(email)) || (await mintDemoSession(email));
  redirect(signedIn ? '/' : '/sign-in?error=demo');
}
