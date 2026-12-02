/**
 * The only module in the Edge Functions that reads the environment (ARCHITECTURE.md §8.7).
 * Validated once at cold start: a missing variable fails the function loudly instead of a request.
 * Edge adapters import npm code only through @nett/* packages, so this validates by hand.
 */

export interface FunctionEnv {
  /** Injected by Supabase: direct Postgres connection string. */
  SUPABASE_DB_URL: string;
  /** Injected by Supabase: the project URL as seen from inside the function runtime. */
  SUPABASE_URL: string;
  /** Secret API key for Storage (`supabase secrets set`), else the legacy service key. Null: no storage. */
  storageKey: string | null;
  /** Public URL of the web app (links in tool results). */
  NETT_APP_URL: string | null;
  /** Public URL of this MCP function; default `<public Supabase URL>/functions/v1/mcp`. */
  NETT_MCP_URL: string | null;
  /** Public Supabase URL (issuer of OAuth access tokens); default SUPABASE_URL. Locally the host URL. */
  NETT_PUBLIC_SUPABASE_URL: string | null;
}

function isUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

function read(name: string): string | null {
  const value = Deno.env.get(name);
  return value === undefined || value.trim() === '' ? null : value.trim();
}

function requireVar(name: string, valid: (v: string) => boolean): string {
  const value = read(name);
  if (value === null || !valid(value)) throw new Error(`environment variable ${name} is missing or invalid`);
  return value;
}

function optionalUrl(name: string): string | null {
  const value = read(name);
  if (value !== null && !isUrl(value)) throw new Error(`environment variable ${name} must be a URL`);
  return value;
}

export function functionEnv(): FunctionEnv {
  return {
    SUPABASE_DB_URL: requireVar('SUPABASE_DB_URL', (v) => v.startsWith('postgres')),
    SUPABASE_URL: requireVar('SUPABASE_URL', isUrl),
    storageKey: read('SUPABASE_SECRET_KEY') ?? read('SUPABASE_SERVICE_ROLE_KEY'),
    NETT_APP_URL: optionalUrl('NETT_APP_URL'),
    NETT_MCP_URL: optionalUrl('NETT_MCP_URL'),
    NETT_PUBLIC_SUPABASE_URL: optionalUrl('NETT_PUBLIC_SUPABASE_URL'),
  };
}
