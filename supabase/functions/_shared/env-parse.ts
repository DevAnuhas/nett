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

// Relative, not @nett/core: Node's tests load this file directly, where the functions' import map
// does not apply. The bundler inlines it either way.
import { parseDailyCap } from '../../../packages/core/src/news.ts';

/** The website (docs/domains.md §1). */
const NEWS_SITE_DEFAULT = 'https://nettsavings.com';

export interface FunctionEnv {
  /**
   * Runtime role nett_app through the Supavisor pooler (D-021), set with `supabase secrets set`.
   * Never the injected SUPABASE_DB_URL: that is the postgres role, which bypasses RLS.
   */
  NETT_DB_URL: string;
  /** Injected by Supabase: the project URL as seen from inside the function runtime. */
  SUPABASE_URL: string;
  /**
   * The key for Storage: SUPABASE_SECRET_KEY should the runtime have one by that name, else the
   * legacy SUPABASE_SERVICE_ROLE_KEY Supabase injects. Null: no storage.
   */
  storageKey: string | null;
  /** The default service credential injected by the project, for the model metadata probe. */
  modelCheckKey: string | null;
  /**
   * Every secret key of the project this function holds, each trimmed, never blank: every entry of
   * the injected SUPABASE_SECRET_KEYS, the legacy SUPABASE_SERVICE_ROLE_KEY, and SUPABASE_SECRET_KEY
   * should the runtime have one by that name (no one can set it: Supabase refuses secrets named
   * SUPABASE_*, and the CLI leaves them out of env files). A key that looks public is dropped,
   * whatever variable it came in (looksPublic). The PDF function accepts a key derived from any of
   * them (statement-files-key.ts), so the web's secret key, whichever of the project's it is, and
   * the app's and MCP's storage key all match.
   */
  projectSecretKeys: string[];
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
   * Resend's full-access key for news (`re_…`, docs/email.md): only the `news` and `jobs` functions
   * use it (D-158, D-180). Null when unset or not one.
   */
  RESEND_NEWS_API_KEY: string | null;
  /** The signing secret of Resend's webhook (`whsec_…`): the `news` function checks every delivery. */
  RESEND_WEBHOOK_SECRET: string | null;
  /** The key of unsubscribe links and IP keys (32+ characters, no spaces): `news` and `jobs`. */
  NEWS_TOKEN_SECRET: string | null;
  /** Sends the `news` function makes a UTC day (default 40, docs/email.md "One daily budget"). */
  NEWS_DAILY_CAP: number;
  /** The website's origin: its confirm and unsubscribe pages, and where form posts land. */
  NEWS_SITE_URL: string;
}

/** The environment and what is worth one log line at cold start (never a value). */
export interface ParsedFunctionEnv {
  env: FunctionEnv;
  warnings: string[];
}

/** What env.ts logs when DEMO_USER_EMAIL is set but is not an address. */
export const DEMO_EMAIL_INVALID_WARNING = 'DEMO_USER_EMAIL is not a valid address; the demo is off';

/** Every key in a JSON object of named keys (SUPABASE_SECRET_KEYS), trimmed and never blank. */
function everyProjectKey(source: string | null): string[] {
  if (source === null) return [];
  try {
    const keys: unknown = JSON.parse(source);
    if (typeof keys !== 'object' || keys === null || Array.isArray(keys)) return [];
    return Object.values(keys).flatMap((key: unknown) =>
      typeof key === 'string' && key.trim() !== '' ? [key.trim()] : [],
    );
  } catch {
    return [];
  }
}

/** The `role` a JWT's payload claims, or null when the text is no JWT. Unverified: only to drop. */
function jwtRole(token: string): string | null {
  const [, payload, ...rest] = token.split('.');
  if (payload === undefined || rest.length !== 1) return null;
  try {
    const base64 = payload.replaceAll('-', '+').replaceAll('_', '/');
    const claims: unknown = JSON.parse(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '=')));
    const role: unknown =
      typeof claims === 'object' && claims !== null ? Reflect.get(claims, 'role') : undefined;
    return typeof role === 'string' ? role : null;
  } catch {
    return null;
  }
}

/**
 * Whether a key is one anyone may hold: a publishable key (`sb_publishable_…`) or a JWT whose role
 * is `anon` (the legacy anon key). A key derived from one must never open the PDF function, so it
 * is dropped from the project's secret keys even if a setting puts it among them.
 */
export function looksPublic(key: string): boolean {
  return key.startsWith('sb_publishable_') || jwtRole(key) === 'anon';
}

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

/** A Resend API key: `re_` and more, no spaces. */
function isResendKey(value: string): boolean {
  return /^re_\S{8,}$/u.test(value);
}

/** A Svix signing secret: `whsec_` and its base64. */
function isWebhookSecret(value: string): boolean {
  return /^whsec_[A-Za-z0-9+/]{8,}={0,2}$/u.test(value);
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

  /** An optional variable only one function uses: invalid reads as unset, with one warning. */
  function optionalChecked(name: string, valid: (v: string) => boolean): string | null {
    const value = read(name);
    if (value === null || valid(value)) return value;
    warnings.push(`${name} is set but is not valid; read as unset`);
    return null;
  }

  function dailyCap(): number {
    const { cap, valid } = parseDailyCap(read('NEWS_DAILY_CAP'));
    if (!valid) {
      warnings.push(`NEWS_DAILY_CAP is not a whole number from 0; the default ${String(cap)} applies`);
    }
    return cap;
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
    projectSecretKeys: [
      ...new Set([
        ...everyProjectKey(read('SUPABASE_SECRET_KEYS')),
        ...[read('SUPABASE_SERVICE_ROLE_KEY'), read('SUPABASE_SECRET_KEY')].filter((k) => k !== null),
      ]),
    ].filter((key) => !looksPublic(key)),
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
    RESEND_NEWS_API_KEY: optionalChecked('RESEND_NEWS_API_KEY', isResendKey),
    RESEND_WEBHOOK_SECRET: optionalChecked('RESEND_WEBHOOK_SECRET', isWebhookSecret),
    NEWS_TOKEN_SECRET: optionalChecked('NEWS_TOKEN_SECRET', isSecret),
    NEWS_DAILY_CAP: dailyCap(),
    NEWS_SITE_URL: optionalUrl('NEWS_SITE_URL') ?? NEWS_SITE_DEFAULT,
  };
  return { env, warnings };
}
