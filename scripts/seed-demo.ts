/**
 * Creates or refreshes the demo workspace (ARCHITECTURE.md §8.1, §12): the demo user through the
 * Supabase Admin API (email confirmed, password from env, profiles.is_demo = true), then a wipe and
 * a reload of the `demo-3-months` scenario through the real use-cases.
 *
 * Env:
 *   SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL)   project API URL
 *   SUPABASE_SECRET_KEY                          Admin API + Storage (server side only)
 *   DATABASE_URL                                 nett_app (D-021) or a local postgres URL
 *   DEMO_USER_EMAIL, DEMO_USER_PASSWORD          password: 16+ chars, upper, lower and digits
 *   DEMO_LAST_DAY                                optional YYYY-MM-DD; default yesterday in Asia/Colombo
 *
 * The scenario is generated in memory to end on DEMO_LAST_DAY (scripts/lib/demo/anchored.ts), so
 * the demo always looks current; `bun scripts/gen-scenarios.ts --anchor <day> --out <dir>` writes
 * the same files to disk for inspection.
 *
 * Safety: an existing user that is not already the demo workspace is never touched.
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
import { demoLastDay, resetDemoWorkspace } from '../packages/server/src/platform/demo.ts';
import { removeOwnerObjects } from '../packages/server/src/platform/demo-storage.ts';
import { upsertUser } from './lib/demo/admin.ts';
import { anchoredDemoScenario } from './lib/demo/anchored.ts';

interface SeedEnv {
  apiUrl: string;
  secretKey: string;
  databaseUrl: string;
  email: string;
  password: string;
  lastDay: string;
}

function required(name: string, value: string | undefined): string {
  if (value === undefined || value.trim() === '') throw new Error(`${name} is required`);
  return value.trim();
}

/** 16+ characters with lower case, upper case and digits: the demo password is public-facing. */
export function isStrongPassword(password: string): boolean {
  return password.length >= 16 && /[a-z]/u.test(password) && /[A-Z]/u.test(password) && /\d/u.test(password);
}

function readEnv(): SeedEnv {
  const { env } = process;
  const password = required('DEMO_USER_PASSWORD', env.DEMO_USER_PASSWORD);
  if (!isStrongPassword(password)) {
    throw new Error('DEMO_USER_PASSWORD must be 16+ characters with upper case, lower case and digits');
  }
  const email = required('DEMO_USER_EMAIL', env.DEMO_USER_EMAIL);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email)) throw new Error('DEMO_USER_EMAIL is not an email address');
  return {
    apiUrl: required('SUPABASE_URL', env.SUPABASE_URL ?? env.NEXT_PUBLIC_SUPABASE_URL),
    secretKey: required('SUPABASE_SECRET_KEY', env.SUPABASE_SECRET_KEY),
    databaseUrl: required('DATABASE_URL', env.DATABASE_URL),
    email,
    password,
    lastDay: env.DEMO_LAST_DAY ?? demoLastDay(new Date(), 'Asia/Colombo'),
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
    await tx`update nett.profiles set is_demo = true, display_name = 'Demo'`;
  });
}

async function main(): Promise<void> {
  const env = readEnv();
  const scenario = anchoredDemoScenario(env.lastDay);
  const { user, created } = await upsertUser(
    { url: env.apiUrl, secretKey: env.secretKey },
    env.email,
    env.password,
  );
  const sql = createDb(env.databaseUrl, { max: 2 });
  registerBlobStore(createSupabaseBlobStore({ url: env.apiUrl, secretKey: env.secretKey }));
  try {
    await claimDemo(sql, user.id, created);
    const removed = await removeOwnerObjects({ url: env.apiUrl, secretKey: env.secretKey }, user.id);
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
