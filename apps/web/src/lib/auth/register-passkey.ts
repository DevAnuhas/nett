/**
 * Adds a passkey for the signed-in user (Supabase native). The options come from Supabase Auth
 * unchanged: residentKey "required" (GoTrue's passkey config), so every passkey is discoverable and
 * "Sign in with a passkey" works with no email typed (docs/DECISIONS.md, email-code sign-in).
 */
import { passkeyRpId } from '@/env';
import { createSupabaseBrowser } from '@/lib/supabase/client';
import { passkeyReach } from './passkey-reach.ts';
import type { PasskeyReach } from './passkey-reach.ts';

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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** What the browser says it supports (WebAuthn Level 3), or null when it has no such call. */
async function clientCapabilities(): Promise<Record<string, unknown> | null> {
  if (typeof PublicKeyCredential === 'undefined') return null;
  const ask: unknown = Reflect.get(PublicKeyCredential, 'getClientCapabilities');
  if (typeof ask !== 'function') return null;
  try {
    const answer: unknown = await Reflect.apply(ask, PublicKeyCredential, []);
    return isRecord(answer) ? answer : null;
  } catch {
    return null;
  }
}

/** Whether passkeys work on this page's address in this browser (lib/auth/passkey-reach.ts). */
export async function passkeyReachHere(): Promise<PasskeyReach> {
  return passkeyReach(globalThis.location.hostname, passkeyRpId(), await clientCapabilities());
}
