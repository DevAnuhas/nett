/**
 * Sign in with Apple's REST API, as Nett's server uses it (docs/sign-in-providers.md §4, D-186): a
 * client secret minted from the Sign in with Apple key (APPLE_SIGN_IN_KEY), a port with two calls,
 * and a fetch adapter. Every call runs in the Supabase functions, where the key lives (D-180); tests
 * pass a fake.
 *
 * API facts this relies on (developer.apple.com/documentation/signinwithapplerestapi:
 * generate-and-validate-tokens, revoke-tokens, errorresponse, tokenresponse; and
 * accountorganizationaldatasharing/creating-a-client-secret; read 10 Dec 2026):
 * - The client secret is an ES256 JWT: header `alg`, `kid` (the key's 10-character id); claims `iss`
 *   (the 10-character team id), `iat`, `exp` (at most 15777000 seconds, six months, after `iat`),
 *   `aud` https://appleid.apple.com, `sub` the client id (bundle id or Services ID), case-sensitive.
 * - POST https://appleid.apple.com/auth/token, form-encoded: client_id, client_secret, code,
 *   grant_type=authorization_code, and redirect_uri only when the authorization request had one.
 *   The answer carries access_token, token_type, expires_in, refresh_token and id_token.
 * - POST https://appleid.apple.com/auth/revoke, form-encoded: client_id, client_secret, token,
 *   token_type_hint=refresh_token. 200 with no body once the token is invalidated, or when it already
 *   was. `invalid_grant` is "a mismatched or invalid client identifier, … or invalid refresh
 *   token" (errorresponse), so it is not "already done".
 * - Failures carry `{ "error": … }`, one of invalid_request, invalid_client, invalid_grant,
 *   unauthorized_client, unsupported_grant_type, invalid_scope.
 *
 * The ID token is read without checking its signature: it comes straight from Apple's token endpoint
 * over TLS, in answer to this server's own request (OpenID Connect Core 1.0 §3.1.3.7, item 6). Its
 * issuer and audience are still checked.
 *
 * The adapter never logs, never keeps a body, never retries (the hourly jobs retry with backoff), and
 * gives up after a bounded time. No error carries a token, a secret or Apple's body; only Apple's
 * error code, when it is one of the six above.
 */
import { withinTime } from '../deadline.ts';
import { isAppleClientId, isSealableToken } from './apple-seal.ts';
import { base64UrlDecode } from './base64url.ts';
import { es256Jwt, importEs256Key } from './es256-jwt.ts';

export const APPLE_ISSUER = 'https://appleid.apple.com';
export const APPLE_API = 'https://appleid.apple.com';
/** The iPhone app's bundle id: tokens from the native sheet are issued to it. */
export const APPLE_APP_CLIENT_ID = 'com.nettsavings.app';
/** The web's Services ID: tokens from the web's redirect are issued to it. */
export const APPLE_WEB_CLIENT_ID = 'com.nettsavings.app.web';
/** The client ids Nett's tokens are issued to (D-151, docs/sign-in-providers.md §3). */
export const APPLE_CLIENT_IDS: readonly string[] = [APPLE_APP_CLIENT_ID, APPLE_WEB_CLIENT_ID];

/** Apple refuses a client secret that lives longer than this (six months). */
export const APPLE_SECRET_MAX_SECONDS = 15_777_000;
/** A secret minted for one request (the token exchange, a revocation). */
export const APPLE_REQUEST_SECRET_SECONDS = 300;
/** Long enough for Apple's usual answer, short enough for the jobs' 30-second budget. */
export const APPLE_TIMEOUT_MS = 8000;

/** The Sign in with Apple key (APPLE_SIGN_IN_KEY): the `.p8`, its key id and the team id. */
export interface AppleSignInKey {
  keyId: string;
  teamId: string;
  /** The `.p8` file's text, as downloaded (a PKCS #8 PEM). */
  privateKeyPem: string;
}

const TEN_CHARACTERS = /^[A-Z0-9]{10}$/u;
/** One line of printable ASCII, no spaces: what Apple's ids and codes are made of. */
const PRINTABLE = /^[\u0021-\u007E]+$/u;

function isPrintable(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length <= max && PRINTABLE.test(value);
}
const APPLE_ERRORS = new Set([
  'invalid_request',
  'invalid_client',
  'invalid_grant',
  'unauthorized_client',
  'unsupported_grant_type',
  'invalid_scope',
]);

/** Whether `value` is one of the client ids Nett's Apple tokens are issued to. */
export function isNettAppleClientId(value: unknown): value is string {
  return typeof value === 'string' && APPLE_CLIENT_IDS.includes(value);
}

/**
 * A client secret for `clientId`: an ES256 JWT from the team, for Apple, valid `lifetimeSeconds`
 * from `now` (whole seconds, at most Apple's six months). RangeError for a key, id or lifetime Apple
 * would refuse; never quotes the key.
 */
export async function appleClientSecret(
  key: AppleSignInKey,
  opts: { clientId: string; now: Date; lifetimeSeconds: number },
): Promise<string> {
  if (!TEN_CHARACTERS.test(key.keyId)) {
    throw new RangeError('apple: the key id is 10 capital letters and digits');
  }
  if (!TEN_CHARACTERS.test(key.teamId)) {
    throw new RangeError('apple: the team id is 10 capital letters and digits');
  }
  if (!isAppleClientId(opts.clientId)) throw new RangeError('apple: the client id is not one');
  const life = opts.lifetimeSeconds;
  if (!Number.isInteger(life) || life < 1 || life > APPLE_SECRET_MAX_SECONDS) {
    throw new RangeError(`apple: a client secret lives 1 to ${APPLE_SECRET_MAX_SECONDS} whole seconds`);
  }
  const signingKey = await importEs256Key(key.privateKeyPem).catch(() => {
    throw new RangeError('apple: the Sign in with Apple key is not a P-256 PKCS #8 private key (.p8)');
  });
  const iat = Math.floor(opts.now.getTime() / 1000);
  return es256Jwt(
    { alg: 'ES256', kid: key.keyId },
    { iss: key.teamId, iat, exp: iat + life, aud: APPLE_ISSUER, sub: opts.clientId },
    signingKey,
  );
}

export interface AppleCallOptions {
  /** Stops the call (the caller's own deadline, a job's budget). */
  signal?: AbortSignal;
}

/** What a code exchange keeps: the refresh token, and whose it is (the ID token's `sub`). */
export interface AppleCodeExchange {
  refreshToken: string;
  /** The person's Apple user id, for the caller to match against their own Apple identity. */
  subject: string;
}

export interface AppleSignInPort {
  /**
   * Exchanges a one-time authorization code (valid five minutes) at /auth/token for the client id
   * it was issued to. Throws AppleError when Apple refuses or cannot answer (`apple_invalid_grant`:
   * the code expired or was used), and RangeError for input Apple could never accept (nothing is
   * sent then).
   */
  exchangeCode: (
    input: { clientId: string; code: string; redirectUri?: string },
    opts?: AppleCallOptions,
  ) => Promise<AppleCodeExchange>;
  /**
   * Revokes a refresh token at /auth/revoke with a secret for its client id. Resolves on 200, which
   * Apple also answers for a token that was already invalid. Anything else throws AppleError: its
   * `invalid_grant` means a mismatched client id or an invalid token, which no retry fixes; the
   * caller decides. RangeError for input that could never be sent.
   */
  revokeRefreshToken: (
    input: { clientId: string; refreshToken: string },
    opts?: AppleCallOptions,
  ) => Promise<void>;
}

/**
 * `bad_key`: the Sign in with Apple key cannot sign (not a P-256 `.p8`, or its key id or team id is
 * not one); nothing was sent. Every other call would fail the same way until the key is fixed.
 */
export type AppleFailure =
  | 'timeout'
  | 'aborted'
  | 'unreachable'
  | 'rejected'
  | 'http'
  | 'invalid_response'
  | 'bad_key';

/** Apple could not answer usefully. Carries a status and Apple's error code, never a body. */
export class AppleError extends Error {
  override name = 'AppleError';
  readonly failure: AppleFailure;
  readonly status: number | null;
  /** Apple's own error code (one of six), when it sent one. */
  readonly appleError: string | null;

  constructor(failure: AppleFailure, opts: { status?: number; appleError?: string | null } = {}) {
    super(
      `Apple: ${failure}${opts.appleError === undefined || opts.appleError === null ? '' : ` (${opts.appleError})`}`,
    );
    this.failure = failure;
    this.status = opts.status ?? null;
    this.appleError = opts.appleError ?? null;
  }

  /** A short code for job records and logs: `apple_invalid_client`, `http_503`, `timeout`, … */
  get code(): string {
    if (this.failure === 'rejected' && this.appleError !== null) return `apple_${this.appleError}`;
    return this.failure === 'http' && this.status !== null ? `http_${this.status}` : this.failure;
  }
}

/** Whether the call was stopped by its caller's own signal: not Apple failing, so never a failed try. */
export function isAppleAborted(error: unknown): boolean {
  return error instanceof AppleError && error.failure === 'aborted';
}

export interface AppleConfig {
  key: AppleSignInKey;
  /** Default APPLE_API. */
  baseUrl?: string;
  /** Per request. Default APPLE_TIMEOUT_MS. */
  timeoutMs?: number;
  /** Default globalThis.fetch. */
  fetch?: typeof fetch;
  /** The clock secrets are minted on. Default the real one. */
  now?: () => Date;
}

function requireClientId(clientId: string): void {
  if (!isNettAppleClientId(clientId)) throw new RangeError('apple: not a client id Nett signs in with');
}

function invalid(): AppleError {
  return new AppleError('invalid_response');
}

function objectOf(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  return Object.fromEntries(Object.entries(value));
}

/** Apple's error code from a failed answer's body, when it is one of the six; the body is dropped. */
async function appleErrorOf(response: Response): Promise<string | null> {
  try {
    const body = objectOf(await response.json());
    const code = body?.error;
    return typeof code === 'string' && APPLE_ERRORS.has(code) ? code : null;
  } catch {
    return null;
  }
}

async function failureOf(response: Response): Promise<AppleError> {
  const appleError = await appleErrorOf(response);
  if (appleError !== null) return new AppleError('rejected', { status: response.status, appleError });
  return new AppleError('http', { status: response.status });
}

/** The ID token's claims, read without its signature (see the module comment). */
function idTokenClaims(idToken: unknown): Record<string, unknown> {
  if (typeof idToken !== 'string') throw invalid();
  const parts = idToken.split('.');
  if (parts.length !== 3) throw invalid();
  try {
    const claims = objectOf(
      JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(base64UrlDecode(parts[1] ?? ''))),
    );
    if (claims === null) throw invalid();
    return claims;
  } catch {
    throw invalid();
  }
}

/** An Apple user id: Apple's are `000123.<hex>.0456`; any one-line id up to 255 characters is read. */
function subjectOf(claims: Record<string, unknown>): string {
  const { sub } = claims;
  if (!isPrintable(sub, 255)) throw invalid();
  return sub;
}

function audienceHas(aud: unknown, clientId: string): boolean {
  return aud === clientId || (Array.isArray(aud) && aud.includes(clientId));
}

/** The refresh token and whose it is, from a successful /auth/token answer for `clientId`. */
async function exchangeAnswer(response: Response, clientId: string): Promise<AppleCodeExchange> {
  let body: Record<string, unknown> | null = null;
  try {
    body = objectOf(await response.json());
  } catch {
    throw invalid();
  }
  if (body === null || !isSealableToken(body.refresh_token)) throw invalid();
  const claims = idTokenClaims(body.id_token);
  if (claims.iss !== APPLE_ISSUER || !audienceHas(claims.aud, clientId)) throw invalid();
  return { refreshToken: body.refresh_token, subject: subjectOf(claims) };
}

function requireCode(code: string): void {
  // A code is one-line printable ASCII; anything else could never be Apple's.
  if (!isPrintable(code, 2048)) throw new RangeError('apple: the authorization code is not one');
}

function requireRedirectUri(uri: string | undefined): void {
  if (uri === undefined) return;
  if (!URL.canParse(uri) || new URL(uri).protocol !== 'https:') {
    throw new RangeError('apple: the redirect URI must be an https URL');
  }
}

export function appleSignInPort(config: AppleConfig): AppleSignInPort {
  const base = (config.baseUrl ?? APPLE_API).replace(/\/+$/u, '');
  const timeoutMs = config.timeoutMs ?? APPLE_TIMEOUT_MS;
  const doFetch = config.fetch ?? globalThis.fetch;
  const clock = config.now ?? ((): Date => new Date());

  /** A secret for one request; a key that cannot sign is `bad_key`, before anything is sent. */
  async function secretFor(clientId: string): Promise<string> {
    try {
      return await appleClientSecret(config.key, {
        clientId,
        now: clock(),
        lifetimeSeconds: APPLE_REQUEST_SECRET_SECONDS,
      });
    } catch {
      throw new AppleError('bad_key');
    }
  }

  /**
   * One form POST and the reading of its answer, all within the timeout: a body that stops arriving
   * is given up on like a silent connection. A stop of the caller's own is `aborted`.
   */
  async function call<T>(
    path: string,
    form: URLSearchParams,
    opts: AppleCallOptions,
    read: (response: Response) => Promise<T>,
  ): Promise<T> {
    // Stopped before anything was sent (while the secret was minted): send nothing.
    if (opts.signal?.aborted === true) throw new AppleError('aborted');
    return withinTime(
      async (deadline) => {
        const signal = opts.signal === undefined ? deadline : AbortSignal.any([deadline, opts.signal]);
        const stopped = (): AppleError | null => {
          if (deadline.aborted) return new AppleError('timeout');
          return opts.signal?.aborted === true ? new AppleError('aborted') : null;
        };
        let response: Response | null = null;
        try {
          response = await doFetch(`${base}${path}`, {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
            body: form,
            signal,
          });
          return await read(response);
        } catch (error) {
          throw stopped() ?? (response === null ? new AppleError('unreachable') : error);
        }
      },
      timeoutMs,
      () => new AppleError('timeout'),
    );
  }

  return {
    async exchangeCode(input, opts = {}) {
      requireClientId(input.clientId);
      requireCode(input.code);
      requireRedirectUri(input.redirectUri);
      const form = new URLSearchParams({
        client_id: input.clientId,
        client_secret: await secretFor(input.clientId),
        code: input.code,
        grant_type: 'authorization_code',
        ...(input.redirectUri === undefined ? {} : { redirect_uri: input.redirectUri }),
      });
      return call('/auth/token', form, opts, async (response) => {
        if (!response.ok) throw await failureOf(response);
        return exchangeAnswer(response, input.clientId);
      });
    },

    async revokeRefreshToken(input, opts = {}) {
      requireClientId(input.clientId);
      if (!isSealableToken(input.refreshToken)) throw new RangeError('apple: the refresh token is not one');
      const form = new URLSearchParams({
        client_id: input.clientId,
        client_secret: await secretFor(input.clientId),
        token: input.refreshToken,
        token_type_hint: 'refresh_token',
      });
      await call('/auth/revoke', form, opts, async (response) => {
        if (!response.ok) throw await failureOf(response);
        await response.body?.cancel().catch(() => null);
      });
    },
  };
}
