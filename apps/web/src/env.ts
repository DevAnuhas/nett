/**
 * The only module in the web app that reads process.env. Validated lazily on first use, so
 * `next build` works without secrets and a missing variable fails loudly at runtime.
 */
import { z } from 'zod';
import { parseEmailCodes } from '@/lib/auth/sign-in-mode';

const publicSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.url(),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().min(10),
  NEXT_PUBLIC_VAPID_PUBLIC_KEY: z.string().min(10).optional(),
});

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Why a DATABASE_URL must not be used, or null. Outside a local stack the app connects as the
 * runtime role (D-021): `nett_app`, or `nett_app.<project-ref>` through the Supavisor pooler.
 * A superuser or service URL would bypass RLS for every request.
 */
function parseUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

export function databaseUrlProblem(value: string): string | null {
  const url = parseUrl(value);
  if (url === null) return 'DATABASE_URL is not a URL';
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    return 'DATABASE_URL is not a postgres URL';
  }
  if (LOOPBACK_HOSTS.has(url.hostname)) return null;
  const user = decodeURIComponent(url.username);
  if (user === 'nett_app' || /^nett_app\.[a-z0-9]+$/u.test(user)) return null;
  return 'DATABASE_URL must connect as nett_app (the runtime role) outside localhost';
}

const serverSchema = publicSchema.extend({
  DATABASE_URL: z.string().superRefine((value, ctx) => {
    const problem = databaseUrlProblem(value);
    if (problem !== null) ctx.addIssue({ code: 'custom', message: problem });
  }),
  // Trimmed as the functions trim theirs: the PDF function's key is derived from it (D-135).
  SUPABASE_SECRET_KEY: z.string().trim().min(10),
  VAPID_PRIVATE_KEY: z.string().min(10).optional(),
  VAPID_SUBJECT: z.string().min(5).optional(),
  CRON_SECRET: z.string().min(24).optional(),
  OPENAI_API_KEY: z.string().min(1).optional(),
  NETT_AI_SMOKE_OWNER_ID: z.string().optional(),
  VERCEL_ENV: z.string().optional(),
  NETT_APNS: z.string().optional(),
  APNS_TEAM_ID: z.string().optional(),
  APNS_KEY_ID: z.string().optional(),
  APNS_PRIVATE_KEY: z.string().optional(),
  APNS_TOPIC: z.string().optional(),
  APNS_CANARY_OWNER_ID: z.string().optional(),
  APNS_CANARY_BINDING_ID: z.string().optional(),
  APNS_CANARY_SESSION_ID: z.string().optional(),
  APNS_OUTBOX_OWNER_ID: z.string().optional(),
  APNS_OUTBOX_BINDING_ID: z.string().optional(),
  APNS_OUTBOX_SESSION_ID: z.string().optional(),
  APNS_OUTBOX_ACTIVE_FROM: z.string().optional(),
  DEMO_USER_EMAIL: z.email().optional(),
  NETT_APP_URL: z.url().optional(),
  /** D-046: "on" only once custom SMTP and the code templates are configured and verified. */
  NETT_EMAIL_CODES: z.string().optional(),
  /**
   * D-119: "delete" lets the daily clean-up of stored files nothing owns remove them. Anything else,
   * or nothing, keeps every run a dry run (it counts, and removes nothing). Set it for Production
   * only, never for Preview or Development: a deployment whose database and Storage are not one
   * project's would see every owner as gone (isStorageSweepDeleting, routes.ts).
   */
  NETT_STORAGE_SWEEP: z.string().optional(),
});

export type PublicEnv = z.infer<typeof publicSchema>;
export type ServerEnv = z.infer<typeof serverSchema>;

// NEXT_PUBLIC_* must be referenced literally so Next can inline them into client bundles.
export function publicEnv(): PublicEnv {
  return publicSchema.parse({
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    NEXT_PUBLIC_VAPID_PUBLIC_KEY: process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY,
  });
}

/** Validates server variables from `source` (exported for tests; the app uses serverEnv()). */
export function parseServerEnv(source: Record<string, string | undefined>): ServerEnv {
  return serverSchema.parse(source);
}

let cachedServerEnv: ServerEnv | null = null;
export function serverEnv(): ServerEnv {
  cachedServerEnv ??= parseServerEnv({ ...process.env, ...publicEnv() });
  return cachedServerEnv;
}

/** The app's public origin (NETT_APP_URL) for cross-site checks; null = each request's own origin. */
export function appOrigin(): string | null {
  const url = serverEnv().NETT_APP_URL;
  return url === undefined ? null : new URL(url).origin;
}

// ------------------------------------------------------------------------------------------
// Additive (UI builder): build-safe flags that never throw when variables are missing.
// ------------------------------------------------------------------------------------------

/**
 * Whether sign-in offers the emailed code (D-046): off unless NETT_EMAIL_CODES is exactly "on".
 * Read directly, not through serverEnv(), so the sign-in page renders even in fixture mode.
 */
export function emailCodesEnabled(): boolean {
  return parseEmailCodes(process.env.NETT_EMAIL_CODES);
}

/** True in `next build`/`next start` output. Inlined by Next at build time. */
export function isProduction(): boolean {
  return process.env.NODE_ENV === 'production';
}

/**
 * Dev-only fixture mode for designing and screenshotting screens without a database or a
 * session (`NETT_UI_FIXTURES=1 bun run dev`). Always false in production builds, whatever the
 * environment says: it bypasses auth, so it must never be reachable in a deployed app.
 */
export function uiFixturesEnabled(): boolean {
  if (isProduction()) return false;
  return process.env.NETT_UI_FIXTURES === '1';
}

/** "Explore the demo" is offered only when the demo account is configured. */
export function demoConfigured(): boolean {
  return Boolean(process.env.DEMO_USER_EMAIL);
}

/** Web push public key, or null when push is not configured. Safe in the browser (public). */
export function publicVapidKey(): string | null {
  const key = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  return key === undefined || key === '' ? null : key;
}
