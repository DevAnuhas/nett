/**
 * Adds a passkey for the signed-in user (Supabase native). The options come from Supabase Auth
 * unchanged: residentKey "required" (GoTrue's passkey config), so every passkey is discoverable and
 * "Sign in with a passkey" works with no email typed (docs/DECISIONS.md, email-code sign-in).
 */
import { createSupabaseBrowser } from '@/lib/supabase/client';

export type PasskeyAdded = 'added' | 'cancelled' | 'failed';

export async function registerPasskey(): Promise<PasskeyAdded> {
  const { error } = await createSupabaseBrowser().auth.registerPasskey();
  if (error === null) return 'added';
  // The person closed the browser's passkey sheet: nothing went wrong.
  return error.name === 'NotAllowedError' ? 'cancelled' : 'failed';
}

/** Whether this device can make a passkey with its own lock (Face ID, Touch ID, Windows Hello…). */
export async function platformPasskeyAvailable(): Promise<boolean> {
  if (typeof PublicKeyCredential === 'undefined') return false;
  try {
    return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}
