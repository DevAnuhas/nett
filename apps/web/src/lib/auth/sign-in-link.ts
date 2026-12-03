/** Whose account an email link's token hash signs into, for /auth/confirm (D-046 as amended). */
import 'server-only';
import { getSql, keepAlive } from '@/lib/server/db';
import { emailForSignInLink, isSignInTokenHash } from '@nett/server/system.ts';
import { maskEmail } from './link-account.ts';

/**
 * The account, masked ("o•••@gmail.com"), read without using the token up; null for a used,
 * unknown or malformed token, or when the database cannot say (the page then says the link is spent).
 */
export async function signInLinkAccount(tokenHash: string): Promise<string | null> {
  if (!isSignInTokenHash(tokenHash)) return null;
  const email = await keepAlive(emailForSignInLink(getSql(), tokenHash)).catch(() => null);
  return email === null ? null : maskEmail(email);
}
