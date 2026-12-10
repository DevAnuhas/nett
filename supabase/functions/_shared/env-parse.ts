/**
 * The Edge Functions' environment, parsed from a reader: env.ts passes Deno.env at cold start;
 * tests pass a record (packages/app-api/test/unit/function-env.test.ts). Pure, with no Deno or
 * Node API, so it runs in both. Edge adapters import npm code only through @nett/* packages, so
 * this validates by hand.
 *
 * A missing or invalid required variable, or an invalid URL, throws: the function fails loudly at
 * cold start instead of on a request. An optional variable that only one feature uses never takes
 * the others down: an invalid DEMO_USER_EMAIL reads as unset (the demo route answers its 409), with
 * one warning that names the variable, never its value.
 */

export interface FunctionEnv {
  /**
   * Runtime role nett_app through the Supavisor pooler (D-021), set with `supabase secrets set`.
   * Never the injected SUPABASE_DB_URL: that is the postgres role, which bypasses RLS.
   */
  NETT_DB_URL: string;
  /** Injected by Supabase: the project URL as seen from inside the function runtime. */
  SUPABASE_URL: string;
  /** Secret API key for Storage (`supabase secrets set`), else the legacy service key. Null: no storage. */
  storageKey: string | null;
  /** The default service credential injected by the project, for the model metadata probe. */
  modelCheckKey: string | null;
  /** Public URL of the web app (links in tool results). */
  NETT_APP_URL: string | null;
  /** Public URL of this MCP function; default `<public Supabase URL>/functions/v1/mcp`. */
  NETT_MCP_URL: string | null;
  /** Public Supabase URL (issuer of OAuth access tokens); default SUPABASE_URL. Locally the host URL. */
  NETT_PUBLIC_SUPABASE_URL: string | null;
  /**
   * The demo workspace's account (`supabase secrets set`), as the web's DEMO_USER_EMAIL: the app's
   * "Explore the demo". Null when unset or not an address: the app is told the demo isn't available.
   */
  DEMO_USER_EMAIL: string | null;
  /**
   * The OpenAI key for AI questions (D-117; `supabase secrets set`, by the owner). Null when unset:
   * the function then has no model and the AI gate answers `off`. Never logged.
   */
  OPENAI_API_KEY: string | null;
  /**
   * The RevenueCat webhook's `Authorization` value (docs/billing.md §8): random, 32+ characters.
   * Null when unset or too short: the `billing` function refuses to start without it.
   */
  REVENUECAT_WEBHOOK_AUTH: string | null;
  /**
   * A RevenueCat v2 secret key (`sk_…`) that may read and delete customers, and its project. Only
   * the `billing` and `jobs` functions use them (D-180); null when unset or not one.
   */
  REVENUECAT_SECRET_KEY: string | null;
  REVENUECAT_PROJECT_ID: string | null;
  /**
   * `on`: every call that needs a subscription checks it (billing.requireAccess, D-173). Anything
   * else, unset included, leaves it off.
   */
  NETT_BILLING_ENFORCE: boolean;
  /** The `jobs` function's bearer secret, as pg_cron sends it (D-180): 32+ characters. */
  JOBS_SECRET: string | null;
  /**
   * The Sign in with Apple key (docs/sign-in-providers.md §5): JSON `{"keyId", "teamId",
   * "privateKey"}`, the key's 10-character id, the team id and the `.p8` as downloaded. Only the
   * `jobs` function uses it today (D-180); null when unset or not one.
   */
  APPLE_SIGN_IN_KEY: AppleSignInKeyEnv | null;
  /**
   * The private keys that open sealed Apple tokens (D-186): JSON `{"<kid>": <P-256 private JWK>}`,
   * as scripts/auth/apple-seal-keygen.ts writes it. Only the `jobs` function; null when unset or
   * not one.
   */
  APPLE_TOKEN_SEAL_PRIVATE: Readonly<Record<string, JsonWebKey>> | null;
}

/** APPLE_SIGN_IN_KEY, read (the shape of @nett/server's AppleSignInKey). */
export interface AppleSignInKeyEnv {
  keyId: string;
  teamId: string;
  privateKeyPem: string;
}

/** The environment and what is worth one log line at cold start (never a value). */
export interface ParsedFunctionEnv {
  env: FunctionEnv;
  warnings: string[];
}

/** What env.ts logs when DEMO_USER_EMAIL is set but is not an address. */
export const DEMO_EMAIL_INVALID_WARNING = 'DEMO_USER_EMAIL is not a valid address; the demo is off';

function defaultProjectKey(source: string | null): string | null {
  if (source === null) return null;
  try {
    const keys: unknown = JSON.parse(source);
    if (typeof keys !== 'object' || keys === null || Array.isArray(keys)) return null;
    const key: unknown = Reflect.get(keys, 'default');
    return typeof key === 'string' && key.trim() !== '' ? key.trim() : null;
  } catch {
    return null;
  }
}

function isUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

/** A postgres URL that logs in as nett_app (pooler user names look like nett_app.<project-ref>). */
function isRuntimeRoleUrl(value: string): boolean {
  try {
    const url = new URL(value);
    const user = decodeURIComponent(url.username);
    return (
      (url.protocol === 'postgres:' || url.protocol === 'postgresql:') && /^nett_app(?:\.|$)/u.test(user)
    );
  } catch {
    return false;
  }
}

/** A bearer secret long enough to be one, with no spaces (JOBS_SECRET). */
function isSecret(value: string): boolean {
  return value.length >= 32 && !/\s/u.test(value);
}

/**
 * The webhook's Authorization value, sent verbatim by RevenueCat (often `Bearer <random>`): long
 * enough to be a secret, on one line.
 */
function isWebhookAuth(value: string): boolean {
  // oxlint-disable-next-line no-control-regex -- matching control characters is the point
  return value.length >= 32 && !/[\u0000-\u001F\u007F]/u.test(value);
}

/** A RevenueCat v2 secret key: `sk_` and more, no spaces. */
function isRevenueCatSecretKey(value: string): boolean {
  return /^sk_\S{8,}$/u.test(value);
}

/** A RevenueCat project id (1-20 characters in RevenueCat's docs; letters, digits, _ and -). */
function isProjectId(value: string): boolean {
  return /^[A-Za-z0-9_-]{1,40}$/u.test(value);
}

/** A JSON object's own fields, or null when the text is not one. */
function jsonObject(value: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(value);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    return Object.fromEntries(Object.entries(parsed));
  } catch {
    return null;
  }
}

const APPLE_TEN_CHARACTERS = /^[A-Z0-9]{10}$/u;
const PKCS8_PEM = /-----BEGIN PRIVATE KEY-----[\s\S]+-----END PRIVATE KEY-----/u;
const BASE64URL = /^[A-Za-z0-9_-]+$/u;
const SEAL_KID = /^[A-Za-z0-9_-]{1,64}$/u;

/** APPLE_SIGN_IN_KEY: the key id, the team id and a PKCS #8 PEM; the key itself is checked when used. */
function appleSignInKey(value: string): AppleSignInKeyEnv | null {
  const fields = jsonObject(value);
  if (fields === null) return null;
  const { keyId, teamId, privateKey } = fields;
  if (typeof keyId !== 'string' || !APPLE_TEN_CHARACTERS.test(keyId)) return null;
  if (typeof teamId !== 'string' || !APPLE_TEN_CHARACTERS.test(teamId)) return null;
  if (typeof privateKey !== 'string' || !PKCS8_PEM.test(privateKey)) return null;
  return { keyId, teamId, privateKeyPem: privateKey };
}

function isJwkPart(part: unknown): part is string {
  return typeof part === 'string' && BASE64URL.test(part);
}

/** One P-256 private JWK, rebuilt with only what opening needs; null when it is not one. */
function sealPrivateJwk(value: unknown): JsonWebKey | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const fields: Record<string, unknown> = Object.fromEntries(Object.entries(value));
  if (fields.kty !== 'EC' || fields.crv !== 'P-256') return null;
  const { x, y, d } = fields;
  if (!isJwkPart(x) || !isJwkPart(y) || !isJwkPart(d)) return null;
  return { kty: 'EC', crv: 'P-256', x, y, d };
}

/** APPLE_TOKEN_SEAL_PRIVATE: at least one key id, each a P-256 private JWK. */
function sealPrivateKeys(value: string): Readonly<Record<string, JsonWebKey>> | null {
  const fields = jsonObject(value);
  if (fields === null) return null;
  // Entries, not assignments: a key id such as `__proto__` stays a key id, never the prototype.
  const keys: [string, JsonWebKey][] = [];
  for (const [kid, field] of Object.entries(fields)) {
    const jwk = sealPrivateJwk(field);
    if (!SEAL_KID.test(kid) || jwk === null) return null;
    keys.push([kid, jwk]);
  }
  return keys.length === 0 ? null : Object.fromEntries(keys);
}

/** One address: something@domain, no spaces. The demo sign-in still checks it is the demo. */
function isEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(value);
}

export function parseFunctionEnv(get: (name: string) => string | undefined): ParsedFunctionEnv {
  const warnings: string[] = [];

  function read(name: string): string | null {
    const value = get(name);
    return value === undefined || value.trim() === '' ? null : value.trim();
  }

  function requireVar(name: string, valid: (v: string) => boolean): string {
    const value = read(name);
    if (value === null || !valid(value)) {
      throw new Error(`environment variable ${name} is missing or invalid`);
    }
    return value;
  }

  function optionalUrl(name: string): string | null {
    const value = read(name);
    if (value !== null && !isUrl(value)) throw new Error(`environment variable ${name} must be a URL`);
    return value;
  }

  function demoEmail(): string | null {
    const value = read('DEMO_USER_EMAIL');
    if (value === null || isEmail(value)) return value;
    warnings.push(DEMO_EMAIL_INVALID_WARNING);
    return null;
  }

  /** An optional variable only one function uses, parsed: invalid reads as unset, with one warning. */
  function optionalParsed<T>(name: string, parse: (v: string) => T | null): T | null {
    const value = read(name);
    if (value === null) return null;
    const parsed = parse(value);
    if (parsed === null) warnings.push(`${name} is set but is not valid; read as unset`);
    return parsed;
  }

  /** An optional variable only one function uses: invalid reads as unset, with one warning. */
  function optionalChecked(name: string, valid: (v: string) => boolean): string | null {
    return optionalParsed(name, (value) => (valid(value) ? value : null));
  }

  function billingEnforced(): boolean {
    const value = read('NETT_BILLING_ENFORCE');
    if (value === null || value === 'on') return value === 'on';
    warnings.push('NETT_BILLING_ENFORCE is not `on`; the subscription is not enforced');
    return false;
  }

  const storageKey = read('SUPABASE_SECRET_KEY') ?? read('SUPABASE_SERVICE_ROLE_KEY');
  const env: FunctionEnv = {
    NETT_DB_URL: requireVar('NETT_DB_URL', isRuntimeRoleUrl),
    SUPABASE_URL: requireVar('SUPABASE_URL', isUrl),
    storageKey,
    modelCheckKey: defaultProjectKey(read('SUPABASE_SECRET_KEYS')) ?? storageKey,
    NETT_APP_URL: optionalUrl('NETT_APP_URL'),
    NETT_MCP_URL: optionalUrl('NETT_MCP_URL'),
    NETT_PUBLIC_SUPABASE_URL: optionalUrl('NETT_PUBLIC_SUPABASE_URL'),
    DEMO_USER_EMAIL: demoEmail(),
    OPENAI_API_KEY: read('OPENAI_API_KEY'),
    REVENUECAT_WEBHOOK_AUTH: optionalChecked('REVENUECAT_WEBHOOK_AUTH', isWebhookAuth),
    REVENUECAT_SECRET_KEY: optionalChecked('REVENUECAT_SECRET_KEY', isRevenueCatSecretKey),
    REVENUECAT_PROJECT_ID: optionalChecked('REVENUECAT_PROJECT_ID', isProjectId),
    NETT_BILLING_ENFORCE: billingEnforced(),
    JOBS_SECRET: optionalChecked('JOBS_SECRET', isSecret),
    APPLE_SIGN_IN_KEY: optionalParsed('APPLE_SIGN_IN_KEY', appleSignInKey),
    APPLE_TOKEN_SEAL_PRIVATE: optionalParsed('APPLE_TOKEN_SEAL_PRIVATE', sealPrivateKeys),
  };
  return { env, warnings };
}
