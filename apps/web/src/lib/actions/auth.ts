'use server';
/** Sign-in by email link and the demo workspace. Passkeys run in the browser (sign-in form). */
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { demoConfigured, serverEnv, uiFixturesEnabled } from '@/env';
import { magicLinkFailure } from '@/lib/auth/messages';
import { requestOrigin, safeNextPath } from '@/lib/auth/paths';
import { createSupabaseServer } from '@/lib/supabase/server';
import { getSql, keepAlive } from '@/lib/server/db';
import { createAuthAdmin } from '@nett/server/platform/auth-admin.ts';
import { demoSignIn } from '@nett/server/platform/demo-auth.ts';

export interface MagicLinkState {
  status: 'idle' | 'sent' | 'error';
  email: string;
  message: string | null;
}

function formText(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === 'string' ? value.trim() : '';
}

const EMAIL = z.email();

export async function sendMagicLinkAction(
  _previous: MagicLinkState,
  formData: FormData,
): Promise<MagicLinkState> {
  const email = formText(formData, 'email');
  const next = safeNextPath(formText(formData, 'next'));
  if (!EMAIL.safeParse(email).success) {
    return { status: 'error', email, message: 'Enter an email address, like you@example.com.' };
  }
  if (uiFixturesEnabled()) return { status: 'sent', email, message: null };

  const incoming = await headers();
  const origin = requestOrigin(
    serverEnv().NETT_APP_URL,
    incoming.get('x-forwarded-host') ?? incoming.get('host'),
    incoming.get('x-forwarded-proto'),
  );
  const supabase = await createSupabaseServer();
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: { emailRedirectTo: `${origin}/auth/callback?next=${encodeURIComponent(next)}` },
  });
  if (error !== null) return { status: 'error', email, message: magicLinkFailure(error.status, error.code) };
  return { status: 'sent', email, message: null };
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
