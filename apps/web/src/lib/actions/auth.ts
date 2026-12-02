'use server';
/** Sign-in by email link and the demo workspace. Passkeys run in the browser (sign-in form). */
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { demoConfigured, serverEnv, uiFixturesEnabled } from '@/env';
import { magicLinkFailure } from '@/lib/auth/messages';
import { requestOrigin, safeNextPath } from '@/lib/auth/paths';
import { createSupabaseServer } from '@/lib/supabase/server';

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

/** Signs into the shared demo workspace (invented data, reset nightly). */
export async function signInDemoAction(): Promise<never> {
  if (uiFixturesEnabled()) redirect('/');
  if (!demoConfigured()) redirect('/sign-in');
  const env = serverEnv();
  const supabase = await createSupabaseServer();
  const { error } = await supabase.auth.signInWithPassword({
    email: env.DEMO_USER_EMAIL ?? '',
    password: env.DEMO_USER_PASSWORD ?? '',
  });
  if (error !== null) redirect('/sign-in?error=demo');
  redirect('/');
}
