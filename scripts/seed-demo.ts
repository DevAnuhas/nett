/**
 * Creates or refreshes the demo workspace (ARCHITECTURE.md §8.1, §12): the demo user through the
 * Supabase Admin API (profiles.is_demo = true; email confirmed, a password nobody knows, no MFA
 * factors or passkeys: visitors are signed in with server-minted links), then a wipe and a reload
 * of the `demo-3-months` scenario through the real use-cases.
 *
 * Env:
 *   SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL)   project API URL
 *   SUPABASE_SECRET_KEY                          Admin API + Storage (server side only)
 *   DATABASE_URL                                 nett_app (D-021) or a local postgres URL
 *   DEMO_USER_EMAIL                              the demo account (no password: sign-in is minted)
 *   DEMO_LAST_DAY                                optional YYYY-MM-DD; default yesterday in Asia/Colombo
 *
 * The scenario is generated in memory to end on DEMO_LAST_DAY (scripts/lib/demo/anchored.ts), so
 * the demo always looks current; `bun scripts/gen-scenarios.ts --anchor <day> --out <dir>` writes
 * the same files to disk for inspection.
 *
 * Safety: an existing user that is not already the demo workspace is never touched (checked before
 * anything about the account changes).
 * Usage: bun run seed:demo
 */
import {
  createDb,
  createSupabaseBlobStore,
  one,
  registerBlobStore,
  withUser,
} from '../packages/server/src/index.ts';
import type { Sql } from '../packages/server/src/index.ts';
import { DEMO_DISPLAY_NAME, demoLastDay, resetDemoWorkspace } from '../packages/server/src/platform/demo.ts';
import { removeOwnerObjects } from '../packages/server/src/platform/demo-storage.ts';
import { createAuthAdmin } from '../packages/server/src/platform/auth-admin.ts';
import { findOrCreateUser } from './lib/demo/admin.ts';
import { DEMO_TIME_ZONE, anchoredDemoScenario } from './lib/demo/anchored.ts';

interface SeedEnv {
  apiUrl: string;
  secretKey: string;
  databaseUrl: string;
  email: string;
  lastDay: string;
}

function required(name: string, value: string | undefined): string {
  if (value === undefined || value.trim() === '') throw new Error(`${name} is required`);
  return value.trim();
}

function readEnv(): SeedEnv {
  const { env } = process;
  const email = required('DEMO_USER_EMAIL', env.DEMO_USER_EMAIL);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email)) throw new Error('DEMO_USER_EMAIL is not an email address');
  return {
    apiUrl: required('SUPABASE_URL', env.SUPABASE_URL ?? env.NEXT_PUBLIC_SUPABASE_URL),
    secretKey: required('SUPABASE_SECRET_KEY', env.SUPABASE_SECRET_KEY),
    databaseUrl: required('DATABASE_URL', env.DATABASE_URL),
    email,
    lastDay: env.DEMO_LAST_DAY ?? demoLastDay(new Date(), DEMO_TIME_ZONE),
  };
}

/** Marks a just-created user as the demo; refuses an existing user that is not already the demo. */
async function claimDemo(sql: Sql, userId: string, created: boolean): Promise<void> {
  await withUser(sql, { type: 'system', userId, id: 'demo-seed', label: 'Demo seed' }, async ({ tx }) => {
    const profile = one(await tx<{ is_demo: boolean }[]>`select is_demo from nett.profiles`, 'demo profile');
    if (profile.is_demo) return;
    if (!created) {
      throw new Error('refusing: DEMO_USER_EMAIL belongs to a user that is not the demo workspace');
    }
    await tx`update nett.profiles set is_demo = true, display_name = ${DEMO_DISPLAY_NAME}`;
  });
}

async function main(): Promise<void> {
  const env = readEnv();
  const scenario = anchoredDemoScenario(env.lastDay);
  const supabase = { url: env.apiUrl, secretKey: env.secretKey };
  const { user, created } = await findOrCreateUser(supabase, env.email);
  const sql = createDb(env.databaseUrl, { max: 2 });
  registerBlobStore(createSupabaseBlobStore(supabase));
  try {
    await claimDemo(sql, user.id, created);
    await createAuthAdmin(supabase).resetUser(user.id, env.email);
    const removed = await removeOwnerObjects(supabase, user.id);
    const summary = await resetDemoWorkspace(sql, user.id, scenario);
    process.stdout.write(
      `${JSON.stringify({ demoUser: created ? 'created' : 'refreshed', removedObjects: removed, ...summary })}\n`,
    );
  } finally {
    await sql.end({ timeout: 5 });
  }
}

if (import.meta.main) {
  try {
    // oxlint-disable-next-line node/no-top-level-await -- a CLI entrypoint, never loaded with require()
    await main();
  } catch (error) {
    process.stderr.write(`seed-demo: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
