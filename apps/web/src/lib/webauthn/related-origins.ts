/**
 * WebAuthn Related Origin Requests (D-104): a browser on an origin outside the RP ID (nettledger.com
 * using passkeys of nett-ledger.vercel.app) fetches https://<RP ID>/.well-known/webauthn and lets
 * the ceremony go ahead only when that origin is listed. The same build serves the file on both
 * hosts, so it lists both: right on the RP ID's host today, and still right if the RP ID ever moves.
 * Served as JSON (the file has no extension), never behind the proxy. Pure.
 */
import { PRODUCTION_ORIGINS } from '../domains.ts';

export const WEBAUTHN_WELL_KNOWN_PATH = '/.well-known/webauthn';

/** What public/.well-known/webauthn holds (a test pins the file to this). */
export const RELATED_ORIGINS_FILE = { origins: [...PRODUCTION_ORIGINS] } as const;

export const WEBAUTHN_WELL_KNOWN_HEADERS: readonly { key: string; value: string }[] = [
  { key: 'Content-Type', value: 'application/json' },
];
