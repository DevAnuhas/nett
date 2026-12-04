'use server';
/**
 * The tap on /auth/confirm (D-102): spends the link's token hash through Supabase Auth and hands
 * back the session's access token and verified address for "Continue as". Nothing is verified on
 * a GET, and nothing is signed in here: the next tap posts to /auth/continue/session. Next.js
 * refuses a server action whose Origin is not this host.
 */
import { confirmEmailLink } from '@/lib/auth/confirm-link';
import type { ConfirmResult } from '@/lib/auth/confirm-link';
import { supabaseVerifyTokenHash } from '@/lib/supabase/confirm-link';

export type { ConfirmResult } from '@/lib/auth/confirm-link';

export async function confirmEmailLinkAction(tokenHash: string, type: string): Promise<ConfirmResult> {
  return confirmEmailLink(tokenHash, type, supabaseVerifyTokenHash);
}
