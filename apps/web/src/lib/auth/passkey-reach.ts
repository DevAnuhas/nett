/**
 * Whether passkeys can work on the page's own address (D-104). Pure.
 *
 * Every passkey is bound to one relying party ID, nett-ledger.vercel.app. On that host (or under
 * it) passkeys work in every browser. On nettledger.com they work only where the browser supports
 * Related Origin Requests (it reads https://<RP ID>/.well-known/webauthn): Chrome and Edge 128+,
 * Safari 18+, not Firefox (Dec 2026). A browser that cannot refuses every ceremony with a
 * SecurityError, so Nett must neither offer a passkey there nor blame a missing passkey.
 */

/**
 * - `native`: the page's host is the RP ID or under it.
 * - `related`: another host, and the browser says it supports Related Origin Requests.
 * - `unknown`: another host, and the browser does not say (older Chrome and Safari support it
 *   without saying so; Firefox does not).
 * - `none`: another host, and the browser says it cannot.
 */
export type PasskeyReach = 'native' | 'related' | 'unknown' | 'none';

export function hostUnderRpId(hostname: string, rpId: string): boolean {
  const host = hostname.toLowerCase();
  const rp = rpId.toLowerCase();
  return host === rp || host.endsWith(`.${rp}`);
}

/**
 * `rpId` unset: the RP ID is taken to be whatever host serves the page (each deployment its own),
 * as before the second domain. `capabilities`: what `PublicKeyCredential.getClientCapabilities()`
 * answered, or null when the browser has no such call.
 */
export function passkeyReach(
  hostname: string,
  rpId: string | undefined,
  capabilities: Readonly<Record<string, unknown>> | null,
): PasskeyReach {
  if (rpId === undefined || rpId === '' || hostUnderRpId(hostname, rpId)) return 'native';
  const related = capabilities?.relatedOrigins;
  if (related === true) return 'related';
  return related === false ? 'none' : 'unknown';
}

/** Whether a passkey can be offered here without a likely failure (the sign-in card, D-046). */
export function canOfferPasskey(reach: PasskeyReach): boolean {
  return reach === 'native' || reach === 'related';
}
