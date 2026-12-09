/**
 * Apple Push Notification service for the iPhone app (docs/ios/PUSH.md).
 * Runtime-agnostic (Web Crypto + an injected fetch).
 *
 * - Provider token: an ES256 JWT `{ alg, kid: APNS_KEY_ID }.{ iss: APNS_TEAM_ID, iat }` signed with
 *   the .p8 key, reused for under 50 minutes (Apple: valid 60, refresh at most every 20).
 * - Payload: title and body from the notification row (already free of SMS text; account numbers
 *   masked again here), `url` only when it is an in-app path, `thread-id` = the notification kind.
 * - Send: POST https://api(.sandbox).push.apple.com/3/device/<token>. APNs needs HTTP/2: the
 *   injected fetch must speak it (Deno's does; Node's needs an h2-enabled dispatcher).
 */
import { NOTIFICATION_LIMITS, isInAppPath, maskAccountNumbers } from '@nett/server/notify.ts';

export const APNS_TOPIC = 'com.arnoandco.nett';
export const APNS_HOSTS = {
  production: 'https://api.push.apple.com',
  development: 'https://api.sandbox.push.apple.com',
} as const;
export type ApnsEnvironment = keyof typeof APNS_HOSTS;

/** Provider tokens are reused for less than this (Apple refuses tokens older than an hour). */
export const PROVIDER_TOKEN_TTL_MS = 50 * 60_000;
/** APNs payload limit for alerts. */
export const MAX_PAYLOAD_BYTES = 4096;

export interface ApnsConfig {
  teamId: string;
  keyId: string;
  /** The .p8 file's contents (PKCS#8 PEM, P-256). */
  privateKey: string;
  topic: string;
}

/** Raw values as the runtime's env module read them. */
export interface ApnsEnv {
  NETT_APNS?: string | null;
  APNS_TEAM_ID?: string | null;
  APNS_KEY_ID?: string | null;
  APNS_PRIVATE_KEY?: string | null;
  APNS_TOPIC?: string | null;
}

const APPLE_ID = /^[A-Z0-9]{10}$/u;

/**
 * APNs settings, or null when push to the app is off (NETT_APNS is anything but `on`). On, every
 * variable must be present and well formed: a half-configured sender fails loudly at startup.
 */
export function apnsConfigFrom(env: ApnsEnv): ApnsConfig | null {
  if (env.NETT_APNS?.trim() !== 'on') return null;
  const teamId = env.APNS_TEAM_ID?.trim() ?? '';
  const keyId = env.APNS_KEY_ID?.trim() ?? '';
  const privateKey = env.APNS_PRIVATE_KEY?.trim() ?? '';
  if (!APPLE_ID.test(teamId)) throw new Error('APNS_TEAM_ID must be the 10-character Apple team id');
  if (!APPLE_ID.test(keyId)) throw new Error('APNS_KEY_ID must be the 10-character key id');
  if (!privateKey.includes('BEGIN PRIVATE KEY')) {
    throw new Error('APNS_PRIVATE_KEY must be the .p8 key (PEM)');
  }
  const topic = env.APNS_TOPIC?.trim() ?? '';
  return { teamId, keyId, privateKey, topic: topic === '' ? APNS_TOPIC : topic };
}

// ------------------------------------------------------------------------------------------
// Provider token (JWT, ES256)
// ------------------------------------------------------------------------------------------

function base64url(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCodePoint(b);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/[=]+$/u, '');
}

function base64urlJson(value: unknown): string {
  return base64url(new TextEncoder().encode(JSON.stringify(value)));
}

/** DER bytes of a PEM block (newlines and `\n` escapes from env files tolerated). */
export function pemToDer(pem: string): Uint8Array<ArrayBuffer> {
  const body = pem
    .replaceAll(String.raw`\n`, '\n')
    .replaceAll(/-----(?:BEGIN|END) [A-Z ]+-----/gu, '')
    .replaceAll(/\s+/gu, '');
  const binary = atob(body);
  const der = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) der[i] = binary.codePointAt(i) ?? 0;
  return der;
}

async function importSigningKey(pem: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('pkcs8', pemToDer(pem), { name: 'ECDSA', namedCurve: 'P-256' }, false, [
    'sign',
  ]);
}

/** A signed provider token for `now` (Web Crypto's ECDSA signature is already JOSE's r||s). */
export async function signProviderToken(config: ApnsConfig, now: Date, key?: CryptoKey): Promise<string> {
  const signingKey = key ?? (await importSigningKey(config.privateKey));
  const input = `${base64urlJson({ alg: 'ES256', kid: config.keyId })}.${base64urlJson({
    iss: config.teamId,
    iat: Math.floor(now.getTime() / 1000),
  })}`;
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    signingKey,
    new TextEncoder().encode(input),
  );
  return `${input}.${base64url(new Uint8Array(signature))}`;
}

export interface ProviderTokens {
  /** The cached token while it is younger than PROVIDER_TOKEN_TTL_MS, else a fresh one. */
  current: (now: Date) => Promise<string>;
  /** Forget the cached token (after APNs answered ExpiredProviderToken). */
  reset: () => void;
}

/** A provider-token cache for one key; create one per sender (no module-level state). */
export function providerTokens(config: ApnsConfig): ProviderTokens {
  let key: CryptoKey | null = null;
  let cached: { token: string; at: number } | null = null;
  return {
    current: async (now) => {
      if (
        cached !== null &&
        now.getTime() - cached.at < PROVIDER_TOKEN_TTL_MS &&
        now.getTime() >= cached.at
      ) {
        return cached.token;
      }
      key ??= await importSigningKey(config.privateKey);
      const token = await signProviderToken(config, now, key);
      cached = { token, at: now.getTime() };
      return token;
    },
    reset: () => {
      cached = null;
    },
  };
}

// ------------------------------------------------------------------------------------------
// Payload
// ------------------------------------------------------------------------------------------

export interface ApnsNotification {
  kind: string;
  title: string;
  body: string;
  url: string | null;
}

export interface ApnsPayload {
  aps: {
    alert: { title: string; body: string };
    sound: 'default';
    'thread-id': string;
  };
  url?: string;
}

function clean(text: string, max: number): string {
  const one = maskAccountNumbers(text.replaceAll(/\s+/gu, ' ').trim());
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

/**
 * The alert for a notification row. Title and body are masked again (defence in depth: the
 * outbox already refuses SMS text and full account numbers), capped to the outbox limits, and the
 * whole payload kept under APNs' 4 KB. A url that is not an in-app path is left out.
 */
export function apnsPayload(n: ApnsNotification): ApnsPayload {
  const payload: ApnsPayload = {
    aps: {
      alert: {
        title: clean(n.title, NOTIFICATION_LIMITS.title),
        body: clean(n.body, NOTIFICATION_LIMITS.body),
      },
      sound: 'default',
      'thread-id': clean(n.kind, 64),
    },
  };
  if (n.url !== null && isInAppPath(n.url)) payload.url = n.url;
  return payload;
}

/** Size of the payload as sent (UTF-8 JSON). */
export function payloadSize(payload: ApnsPayload): number {
  return new TextEncoder().encode(JSON.stringify(payload)).byteLength;
}

// ------------------------------------------------------------------------------------------
// Send
// ------------------------------------------------------------------------------------------

export type ApnsResult =
  | { status: 'sent'; apnsId: string | null }
  /** The token is dead (410, or 400 BadDeviceToken / DeviceTokenNotForTopic): delete the row. */
  | { status: 'drop_token'; reason: string; invalidatedAt?: number }
  /** Worth another try later (429, 5xx, an expired provider token, network). */
  | { status: 'retry'; reason: string }
  /** Our request is wrong; retrying will not help. */
  | { status: 'failed'; reason: string };

export type Fetch = (input: string, init: RequestInit) => Promise<Response>;

const DEAD_TOKEN_REASONS = new Set(['BadDeviceToken', 'DeviceTokenNotForTopic', 'Unregistered']);
const RETRY_REASONS = new Set(['ExpiredProviderToken', 'TooManyProviderTokenUpdates']);

async function responseError(res: Response): Promise<{ reason: string; invalidatedAt?: number }> {
  try {
    const body: unknown = await res.json();
    if (typeof body === 'object' && body !== null) {
      const reason: unknown = Reflect.get(body, 'reason');
      const timestamp: unknown = Reflect.get(body, 'timestamp');
      return {
        reason: typeof reason === 'string' ? reason.slice(0, 100) : `HTTP ${res.status}`,
        ...(res.status === 410 &&
        typeof timestamp === 'number' &&
        Number.isSafeInteger(timestamp) &&
        timestamp > 0
          ? { invalidatedAt: timestamp }
          : {}),
      };
    }
  } catch {
    // An empty or malformed provider error still has an HTTP status.
  }
  return { reason: `HTTP ${res.status}` };
}

/** Classifies an APNs response (exported for tests). */
export async function apnsResult(res: Response): Promise<ApnsResult> {
  if (res.status === 200) return { status: 'sent', apnsId: res.headers.get('apns-id') };
  const error = await responseError(res);
  const { reason } = error;
  if (res.status === 410 || DEAD_TOKEN_REASONS.has(reason)) return { status: 'drop_token', ...error };
  if (res.status === 429 || res.status >= 500 || RETRY_REASONS.has(reason)) {
    return { status: 'retry', reason };
  }
  return { status: 'failed', reason };
}

export interface ApnsTarget {
  token: string;
  environment: ApnsEnvironment;
}

/**
 * Sends one alert. Never throws for an APNs or network failure: the caller settles the outbox row
 * from the result, and deletes the token on `drop_token`.
 */
export async function sendApns(
  fetch: Fetch,
  auth: { config: ApnsConfig; providerToken: string },
  target: ApnsTarget,
  payload: ApnsPayload,
): Promise<ApnsResult> {
  if (!/^[0-9a-f]{64,200}$/u.test(target.token)) return { status: 'drop_token', reason: 'BadDeviceToken' };
  if (payloadSize(payload) > MAX_PAYLOAD_BYTES) return { status: 'failed', reason: 'PayloadTooLarge' };
  try {
    const res = await fetch(`${APNS_HOSTS[target.environment]}/3/device/${target.token}`, {
      method: 'POST',
      headers: {
        authorization: `bearer ${auth.providerToken}`,
        'apns-topic': auth.config.topic,
        'apns-push-type': 'alert',
        'apns-priority': '10',
        'content-type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
    return await apnsResult(res);
  } catch {
    return { status: 'retry', reason: 'network' };
  }
}
