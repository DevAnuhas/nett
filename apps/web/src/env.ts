/**
 * The only module in the web app that reads process.env. Validated lazily on first use, so
 * `next build` works without secrets and a missing variable fails loudly at runtime.
 */
import { z } from 'zod';

const publicSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.url(),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().min(10),
  NEXT_PUBLIC_VAPID_PUBLIC_KEY: z.string().min(10).optional(),
});

const serverSchema = publicSchema.extend({
  DATABASE_URL: z.string().startsWith('postgres'),
  SUPABASE_SECRET_KEY: z.string().min(10),
  VAPID_PRIVATE_KEY: z.string().min(10).optional(),
  VAPID_SUBJECT: z.string().min(5).optional(),
  CRON_SECRET: z.string().min(24).optional(),
  DEMO_USER_EMAIL: z.email().optional(),
  DEMO_USER_PASSWORD: z.string().min(12).optional(),
  NETT_APP_URL: z.url().optional(),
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

let cachedServerEnv: ServerEnv | null = null;
export function serverEnv(): ServerEnv {
  cachedServerEnv ??= serverSchema.parse({ ...process.env, ...publicEnv() });
  return cachedServerEnv;
}

// ------------------------------------------------------------------------------------------
// Additive (UI builder): build-safe flags that never throw when variables are missing.
// ------------------------------------------------------------------------------------------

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

/** "Explore the demo" is offered only when both demo credentials are configured. */
export function demoConfigured(): boolean {
  return Boolean(process.env.DEMO_USER_EMAIL) && Boolean(process.env.DEMO_USER_PASSWORD);
}

/** Web push public key, or null when push is not configured. Safe in the browser (public). */
export function publicVapidKey(): string | null {
  const key = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  return key === undefined || key === '' ? null : key;
}
