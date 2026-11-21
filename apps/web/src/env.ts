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
