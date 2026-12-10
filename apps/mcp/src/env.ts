/**
 * The only module in apps/mcp that reads process.env (docs/mcp-server.md §5). Read and validated
 * once, when xmcp loads the middleware at cold start, so a missing or invalid variable fails the
 * instance loudly instead of a request. A message names the variable, never its value.
 */
import { z } from 'zod';

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

function parsedUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

/**
 * Whether `value` may be the MCP host's database URL: a postgres URL that logs in as the runtime
 * role (D-021), `nett_app` or `nett_app.<project-ref>` through the Supavisor pooler, or any role on
 * a local stack. A superuser or service URL would bypass RLS for every request.
 */
export function isRuntimeDatabaseUrl(value: string): boolean {
  const url = parsedUrl(value);
  if (url === null || (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:')) return false;
  if (LOOPBACK_HOSTS.has(url.hostname)) return true;
  const user = decodeURIComponent(url.username);
  return user === 'nett_app' || /^nett_app\.[a-z0-9]+$/u.test(user);
}

function isHttpUrl(value: string): boolean {
  const url = parsedUrl(value);
  return url !== null && (url.protocol === 'https:' || url.protocol === 'http:');
}

/**
 * Whether `value` may be this host's resource URL: `/mcp`, the one path the app serves the endpoint
 * at, over https, or http on a local stack. Nothing after the path: clients compare it exactly.
 */
export function isResourceUrl(value: string): boolean {
  const url = parsedUrl(value);
  if (url === null || url.pathname !== '/mcp' || url.search !== '' || url.hash !== '') return false;
  return url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname));
}

/** Surrounding space trimmed, and an empty or blank value read as unset. */
function blankAsUnset(value: unknown): unknown {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

function validText(valid: (text: string) => boolean = () => true) {
  return z.string().refine(valid);
}

/** A variable that must be set, and valid. */
function required(valid?: (text: string) => boolean) {
  return z.preprocess(blankAsUnset, validText(valid));
}

/** A variable that may be unset (or blank), and is valid when set. */
function optional(valid?: (text: string) => boolean) {
  return z.preprocess(blankAsUnset, validText(valid).optional());
}

const schema = z.object({
  /** The runtime role through Supavisor's transaction pooler (port 6543). */
  NETT_DB_URL: required(isRuntimeDatabaseUrl),
  /** The Supabase project URL: the token issuer and its key set. */
  SUPABASE_URL: required(isHttpUrl),
  /** The public Supabase URL when it differs from SUPABASE_URL (a local stack). */
  NETT_PUBLIC_SUPABASE_URL: optional(isHttpUrl),
  /** Storage for statement and receipt uploads. Unset: no storage, as the function without it. */
  SUPABASE_SECRET_KEY: optional(),
  /** The web app (links in tool results): https://app.nettsavings.com. */
  NETT_APP_URL: required(isHttpUrl),
  /** The model for explain_question and answer_proposal. Unset: the AI gate answers `off`. */
  OPENAI_API_KEY: optional(),
  /** This host's MCP endpoint, the protected resource: https://mcp.nettsavings.com/mcp. */
  NETT_MCP_URL: required(isResourceUrl),
  /**
   * `on`: every tool call needs a subscription and the AI pauses without one (docs/billing.md §4,
   * D-173). Anything else, unset included, leaves both off, as for the Supabase function.
   */
  NETT_BILLING_ENFORCE: z
    .preprocess(blankAsUnset, z.string().optional())
    .transform((value) => value === 'on'),
});

export type McpEnv = z.infer<typeof schema>;

/** The environment from `source`, or an error naming every missing or invalid variable. */
export function parseMcpEnv(source: Readonly<Record<string, string | undefined>>): McpEnv {
  const parsed = schema.safeParse(source);
  if (parsed.success) return parsed.data;
  const names = [...new Set(parsed.error.issues.map((issue) => String(issue.path[0])))].toSorted();
  throw new Error(`apps/mcp environment: missing or invalid ${names.join(', ')}`);
}

/**
 * The warning the Supabase function gives in the same case (supabase/functions/_shared/env-parse.ts),
 * word for word until that function is retired: a switch that is set but is not `on` (`ON`, `true`)
 * leaves the subscription unenforced, the unsafe direction, so it is said, never silently. Never
 * the value.
 */
export const BILLING_SWITCH_WARNING = 'NETT_BILLING_ENFORCE is not `on`; the subscription is not enforced';

/** The warnings `source` gives without being refused: today only a mistyped billing switch. */
export function envWarnings(source: Readonly<Record<string, string | undefined>>): string[] {
  const value = blankAsUnset(source.NETT_BILLING_ENFORCE);
  return value === undefined || value === 'on' ? [] : [BILLING_SWITCH_WARNING];
}

export function mcpEnv(): McpEnv {
  const env = parseMcpEnv(process.env);
  for (const warning of envWarnings(process.env)) {
    // oxlint-disable-next-line no-console -- the host's log sink (Vercel collects stderr); no value
    console.warn(warning);
  }
  return env;
}
