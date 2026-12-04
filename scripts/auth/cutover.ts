/**
 * The domain cutover for auth (D-106): ONE reviewed command sets the production Supabase project's
 * Resend SMTP, every auth email template, the email limit, the site URL, the redirect allow-list and
 * the passkey origins, through the Management API (`PATCH /v1/projects/{ref}/config/auth`).
 *
 * Dry run by default: it reads the project's config, prints what would change (secrets never
 * printed), and writes nothing. Run it only when Anik relays that nettledger.com is bought and
 * Resend shows the domain verified (docs/workflows/domain-cutover.md).
 *
 *   # secrets by private prompt first (docs/email.md "Secrets"): SUPABASE_ACCESS_TOKEN, RESEND_API_KEY
 *   SUPABASE_PROJECT_REF=… NETT_SMTP_SENDER=…@nettledger.com bun scripts/auth/cutover.ts
 *   … bun scripts/auth/cutover.ts --apply --before-file ~/nett-cutover/before.json
 *   … bun scripts/auth/cutover.ts --rollback ~/nett-cutover/before.json [--keys site_url,…] [--apply]
 *
 * --without-passkey-origins leaves `webauthn_rp_origins` alone: for when the Management API refuses
 * an origin outside the RP ID (its docs ask for one under it; GoTrue itself does not check, D-104).
 * Passkeys then work only on nett-ledger.vercel.app; the email code works everywhere.
 *
 * --apply saves the project's current values of every key a rollback restores to --before-file
 * (never inside the repo, never over an existing file), writes the patch, then reads the config
 * back and fails unless every key reads as sent. It never changes the passkey RP ID, DNS, Vercel
 * or anything outside auth.
 */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PASSKEY_RP_ID } from '../../apps/web/src/lib/domains.ts';
import {
  CONTEXT_KEYS,
  EMAILS_PER_HOUR,
  RESEND_FREE_CAPS,
  configDiff,
  worstCaseEmails,
} from './email-config.ts';
import { ROLLBACK_KEYS, cutoverPlan, listEntries, rollbackPatch, unapplied } from './cutover-config.ts';
import { APP_REDIRECT } from './email-templates.ts';
import { REPO_ROOT, readLocalEmail } from './local-email.ts';
import type { LocalEmail } from './local-email.ts';

type ConfigValue = string | number | boolean | null;
type Patch = Record<string, ConfigValue>;

export interface CutoverIo {
  env: Readonly<Record<string, string | undefined>>;
  fetch: typeof fetch;
  write: (text: string) => void;
  readLocal: () => Promise<LocalEmail>;
  readText: (file: string) => Promise<string>;
  /** Creates `file` with `text`; fails when it exists. */
  createText: (file: string, text: string) => Promise<void>;
  repoRoot: string;
}

const DEFAULT_API = 'https://api.supabase.com';

/** The Management API's base URL: Supabase's, or a local stub for tests (never another host). */
function apiBase(env: CutoverIo['env']): string {
  const configured = env.NETT_MANAGEMENT_API_URL ?? DEFAULT_API;
  const url = new URL(configured);
  const local = url.protocol === 'http:' && (url.hostname === '127.0.0.1' || url.hostname === 'localhost');
  if (configured !== DEFAULT_API && !local) {
    throw new Error('NETT_MANAGEMENT_API_URL may only be a local stub (http://127.0.0.1:<port>)');
  }
  return configured.replace(/\/+$/u, '');
}

function required(env: CutoverIo['env'], name: string): string {
  const value = env[name];
  if (value === undefined || value === '') throw new Error(`set ${name}`);
  return value;
}

function argValue(args: readonly string[], flag: string): string | null {
  const at = args.indexOf(flag);
  if (at === -1) return null;
  const value = args[at + 1];
  if (value === undefined || value.startsWith('--')) throw new Error(`${flag} needs a value`);
  return value;
}

/** Every secret this run holds, replaced wherever text is printed (an error body that echoes one). */
function redactor(env: CutoverIo['env']): (text: string) => string {
  const secrets = [env.SUPABASE_ACCESS_TOKEN, env.RESEND_API_KEY].filter(
    (s): s is string => s !== undefined && s.length >= 8,
  );
  return (text) => {
    let out = text;
    for (const secret of secrets) out = out.replaceAll(secret, '<redacted>');
    return out;
  };
}

async function managementApi(
  io: CutoverIo,
  method: 'GET' | 'PATCH',
  body?: Patch,
): Promise<Record<string, unknown>> {
  const ref = encodeURIComponent(required(io.env, 'SUPABASE_PROJECT_REF'));
  const res = await io.fetch(`${apiBase(io.env)}/v1/projects/${ref}/config/auth`, {
    method,
    headers: {
      authorization: `Bearer ${required(io.env, 'SUPABASE_ACCESS_TOKEN')}`,
      'content-type': 'application/json',
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!res.ok) throw new Error(`${method} config/auth: ${res.status} ${await res.text()}`);
  const json: unknown = await res.json();
  if (typeof json !== 'object' || json === null) throw new Error(`${method} config/auth: not an object`);
  return Object.fromEntries(Object.entries(json));
}

/** A before-file path outside the repository (production config never lands in git). */
function outsideRepo(io: CutoverIo, file: string): string {
  const resolved = path.resolve(file.replace(/^~(?=\/)/u, io.env.HOME ?? '~'));
  const relative = path.relative(io.repoRoot, resolved);
  if (!relative.startsWith('..') && !path.isAbsolute(relative)) {
    throw new Error('--before-file must be outside the repository');
  }
  return resolved;
}

function summary(io: CutoverIo, mode: string, current: Record<string, unknown>): string[] {
  const worst = worstCaseEmails(EMAILS_PER_HOUR, { restartsPerDay: 1, emailsPerSend: 1 });
  return [
    `Nett auth cutover (D-106), project ${required(io.env, 'SUPABASE_PROJECT_REF')}: ${mode}`,
    '',
    `Not changed here: DNS, Vercel domains, the passkey RP ID (stays ${PASSKEY_RP_ID}).`,
    `Email limit: ${EMAILS_PER_HOUR} an hour, at most ${worst.perUtcDay} a UTC day and ${worst.perMonth} a month (Resend free: ${RESEND_FREE_CAPS.perUtcDay} and ${RESEND_FREE_CAPS.perMonth}; D-105).`,
    '',
    'Current (read only):',
    ...CONTEXT_KEYS.map((key) => `  ${key}: ${JSON.stringify(current[key] ?? null)}`),
    `  site_url: ${JSON.stringify(current.site_url ?? null)}`,
    `  webauthn_rp_id: ${JSON.stringify(current.webauthn_rp_id ?? null)}`,
    '',
  ];
}

async function cutover(
  args: readonly string[],
  io: CutoverIo,
  say: (lines: string[]) => void,
): Promise<number> {
  const apply = args.includes('--apply');
  const local = await io.readLocal();
  const current = await managementApi(io, 'GET');
  const resendKey = io.env.RESEND_API_KEY ?? null;
  const plan = cutoverPlan(
    local.patch,
    {
      resendKey: resendKey === '' ? null : resendKey,
      senderEmail: required(io.env, 'NETT_SMTP_SENDER'),
      senderName: io.env.NETT_SMTP_SENDER_NAME ?? 'Nett',
    },
    current,
  );
  if (!plan.ok) throw new Error(plan.error);
  if (args.includes('--without-passkey-origins')) delete plan.patch.webauthn_rp_origins;
  say([
    ...summary(io, apply ? 'applying' : 'dry run (add --apply --before-file <path> to write)', current),
    'Changes:',
    ...configDiff(current, plan.patch),
  ]);
  if (!listEntries(current.uri_allow_list).includes(APP_REDIRECT)) {
    say([
      '',
      `Note: ${APP_REDIRECT} is not on the redirect allow-list. Until the owner adds it, Auth answers the iPhone app's sign-ins with the Site URL, so their links carry no via=app and open in Safari, not the app (D-103).`,
    ]);
  }
  if (plan.missingSecret) {
    say(['', 'RESEND_API_KEY is not set: the dry run shows the rest; --apply refuses.']);
  }
  if (!apply) return 0;
  if (plan.missingSecret) throw new Error('set RESEND_API_KEY');
  const beforeFile = argValue(args, '--before-file');
  if (beforeFile === null) {
    throw new Error('--apply needs --before-file <path outside the repo> for rollback');
  }
  const before = Object.fromEntries(ROLLBACK_KEYS.map((key) => [key, current[key] ?? null]));
  const saved = outsideRepo(io, beforeFile);
  await io.createText(saved, `${JSON.stringify(before, null, 2)}\n`);
  say(['', `Saved the current values for rollback: ${saved}`]);
  await managementApi(io, 'PATCH', plan.patch);
  const after = await managementApi(io, 'GET');
  const off = unapplied(plan.patch, after);
  if (off.length > 0) {
    say([`Written, but these read back differently: ${off.join(', ')}. Check them before going on.`]);
    return 1;
  }
  say([`Done: ${Object.keys(plan.patch).length} keys written and read back as sent.`]);
  return 0;
}

async function rollback(
  file: string,
  args: readonly string[],
  io: CutoverIo,
  say: (lines: string[]) => void,
): Promise<number> {
  const apply = args.includes('--apply');
  const keys = argValue(args, '--keys');
  const before: unknown = JSON.parse(await io.readText(file));
  if (typeof before !== 'object' || before === null) throw new Error(`${file} is not a saved before-file`);
  const restore = rollbackPatch(
    Object.fromEntries(Object.entries(before)),
    keys === null ? null : keys.split(',').map((key) => key.trim()),
  );
  if (!restore.ok) throw new Error(restore.error);
  const current = await managementApi(io, 'GET');
  say([
    `Nett auth rollback (D-106), project ${required(io.env, 'SUPABASE_PROJECT_REF')}: ${apply ? 'applying' : 'dry run (add --apply to write)'}`,
    '',
    'Changes:',
    ...configDiff(current, restore.patch),
  ]);
  if (!apply) return 0;
  await managementApi(io, 'PATCH', restore.patch);
  say([`Done: ${Object.keys(restore.patch).length} keys restored.`]);
  return 0;
}

/** Runs the command; returns the exit code. Every line it prints has the run's secrets redacted. */
export async function runCutover(args: readonly string[], io: CutoverIo): Promise<number> {
  const redact = redactor(io.env);
  const say = (lines: string[]) => {
    io.write(`${redact(lines.join('\n'))}\n`);
  };
  try {
    const rollbackFile = argValue(args, '--rollback');
    return rollbackFile === null ? await cutover(args, io, say) : await rollback(rollbackFile, args, io, say);
  } catch (error) {
    say([`refused: ${error instanceof Error ? error.message : String(error)}`]);
    return 1;
  }
}

async function main(): Promise<void> {
  process.exitCode = await runCutover(process.argv.slice(2), {
    env: process.env,
    fetch,
    write: (text) => {
      process.stdout.write(text);
    },
    readLocal: async () => readLocalEmail(),
    readText: async (file) => readFile(file, 'utf8'),
    createText: async (file, text) => writeFile(file, text, { flag: 'wx', mode: 0o600 }),
    repoRoot: REPO_ROOT,
  });
}

if (import.meta.main) {
  // oxlint-disable-next-line node/no-top-level-await -- a CLI entrypoint, never loaded with require()
  await main();
}
