/** Setting, reading and clearing the passkey offer cookie (see passkey-offer.ts). Server only. */
import 'server-only';
import { cookies } from 'next/headers';
import { isProduction, serverEnv, uiFixturesEnabled } from '@/env';
import { getSessionUser } from '@/lib/server/session';
import { PASSKEY_OFFER_COOKIE, PASSKEY_OFFER_SECONDS, sessionIdOf } from './passkey-offer.ts';

/** The passkey offer cookie for the session this access token belongs to (null: none to offer). */
export function passkeyOfferCookie(accessToken: string | null | undefined): {
  name: string;
  value: string;
  options: { httpOnly: true; sameSite: 'lax'; secure: boolean; path: '/'; maxAge: number };
} | null {
  const sessionId = uiFixturesEnabled() ? 'fixture' : sessionIdOf(accessToken);
  if (sessionId === null) return null;
  return {
    name: PASSKEY_OFFER_COOKIE,
    value: sessionId,
    options: {
      httpOnly: true,
      sameSite: 'lax',
      secure: isProduction(),
      path: '/',
      maxAge: PASSKEY_OFFER_SECONDS,
    },
  };
}

/** After a code or link sign-in: offer a passkey to this session (and no other). */
export async function offerPasskey(accessToken: string | null | undefined): Promise<void> {
  const offer = passkeyOfferCookie(accessToken);
  if (offer === null) return;
  const store = await cookies();
  store.set(offer.name, offer.value, offer.options);
}

export async function clearPasskeyOffer(): Promise<void> {
  const store = await cookies();
  store.delete(PASSKEY_OFFER_COOKIE);
}

/** Whether the shell should offer a passkey now: this session just signed in by code or link, not the demo. */
export async function passkeyOfferPending(): Promise<boolean> {
  const store = await cookies();
  const offered = store.get(PASSKEY_OFFER_COOKIE)?.value;
  if (offered === undefined || offered === '') return false;
  if (uiFixturesEnabled()) return true;
  const user = await getSessionUser();
  if (user === null || user.sessionId !== offered) return false;
  const demo = serverEnv().DEMO_USER_EMAIL;
  return demo === undefined || user.email?.toLowerCase() !== demo.toLowerCase();
}
