/**
 * Where Nett is served in production (D-103, D-104). One Vercel project answers on both hosts with
 * the same build. Pure: the cutover script (scripts/auth/cutover.ts) and the served files' tests
 * read it, so the domains are written once.
 */

/** The new canonical address (the owner buys it; D-103). */
export const CANONICAL_ORIGIN = 'https://nettledger.com';

/** The address Nett launched on. It keeps serving the whole app: never redirected (D-104). */
export const LEGACY_ORIGIN = 'https://nett-ledger.vercel.app';

/**
 * The passkey relying party ID. Every passkey made so far is bound to it, so it stays (D-104):
 * nettledger.com uses these passkeys through a Related Origin Request (/.well-known/webauthn).
 */
export const PASSKEY_RP_ID = 'nett-ledger.vercel.app';

export const PRODUCTION_ORIGINS = [CANONICAL_ORIGIN, LEGACY_ORIGIN] as const;
