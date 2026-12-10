/**
 * Renews the web's Sign in with Apple client secret (docs/sign-in-providers.md §3, D-185): a JWT
 * signed with the Sign in with Apple key, `sub` the Services ID, valid five months (Apple allows six),
 * set on the hosted project's Apple provider through the Management API with the owner's own access
 * token, and its expiry recorded in nett.key_expiries for the admin panel's warnings.
 *
 *   # SUPABASE_ACCESS_TOKEN first, by private prompt (docs/email.md "Secrets"), never on the command line
 *   SUPABASE_PROJECT_REF=… bun scripts/auth/apple-client-secret.ts --key ~/…/AuthKey_<KEYID>.p8          # dry run
 *   SUPABASE_PROJECT_REF=… bun scripts/auth/apple-client-secret.ts --key ~/…/AuthKey_<KEYID>.p8 --apply  # writes
 *
 * Flags: --key-id (default: from the AuthKey_<KEYID>.p8 file name), --team-id (default the Apple team,
 * D-151). The key file must be outside every repository.
 *
 * A dry run reads the Apple provider's settings (only whether it is on and its client ids) and shows
 * the plan. --apply refuses when the provider's first client id is not the Services ID (Supabase
 * signs the web flow's requests with the first one, so the secret would not match), sets only
 * `external_apple_secret` (PATCH /v1/projects/{ref}/config/auth), then records the expiry through
 * the Management API's SQL endpoint (POST /v1/projects/{ref}/database/query) with bound values. The
 * SQL endpoint is used because the token is already in hand for the PATCH, and a separate step for
 * the owner would be a step that can be forgotten, leaving the admin panel's warning wrong; when it
 * fails, the SQL line is printed for the owner to run in the SQL editor. The PATCH comes first: an
 * expiry recorded for a secret Supabase never took would hide the real one's.
 *
 * Management API facts (supabase.com/docs/reference/api: v1-update-auth-service-config,
 * v1-run-a-query; read 10 Dec 2026): PATCH config/auth accepts `external_apple_secret` (string) and
 * answers with the whole config, the secret included, so no answer is ever printed; POST
 * database/query takes `{ query, parameters }` and answers 201.
 *
 * It never prints the secret, the access token or anything Supabase answers beyond a status.
 */
import { readFile } from 'node:fs/promises';
import { APPLE_WEB_CLIENT_ID, appleClientSecret } from '../../packages/server/src/auth/apple.ts';
import { assertOutsideRepository } from './outside-repository.ts';

/** Five months: inside Apple's six, with a month to renew after the admin panel's first warning. */
export const SECRET_LIFETIME_DAYS = 150;
/** The secret's name in nett.key_expiries. */
export const KEY_EXPIRY_NAME = 'apple.web_client_secret';
/** The Apple team (D-151). */
export const DEFAULT_TEAM_ID = 'FMS4W53T57';

const REPO_ROOT = decodeURIComponent(new URL('../../', import.meta.url).pathname);
const MANAGEMENT_API = 'https://api.supabase.com/v1/projects';
const DAY_MS = 86_400_000;
const KEY_FILE_NAME = /(?:^|\/)AuthKey_(?<id>[A-Z0-9]{10})\.p8$/u;
const PROJECT_REF = /^[a-z0-9]{20}$/u;
const USAGE =
  'usage: bun scripts/auth/apple-client-secret.ts --key <AuthKey_<KEYID>.p8> [--key-id <id>] [--team-id <id>] [--apply]';

export interface ClientSecretArgs {
  keyPath: string;
  keyId: string | undefined;
  teamId: string;
  apply: boolean;
}

/** The command line: `--key <path>`, optional `--key-id` and `--team-id`, and `--apply`. */
export function parseArgs(args: readonly string[]): ClientSecretArgs {
  const values = new Map<string, string>();
  let apply = false;
  for (let i = 0; i < args.length; i += 1) {
    const flag = args[i];
    if (flag === '--apply') {
      apply = true;
    } else if (flag === '--key' || flag === '--key-id' || flag === '--team-id') {
      const value = args[i + 1];
      if (value === undefined) throw new Error(USAGE);
      values.set(flag, value);
      i += 1;
    } else {
      throw new Error(USAGE);
    }
  }
  const keyPath = values.get('--key');
  if (keyPath === undefined) throw new Error(USAGE);
  return {
    keyPath,
    keyId: values.get('--key-id'),
    teamId: values.get('--team-id') ?? DEFAULT_TEAM_ID,
    apply,
  };
}

/** The key id in the file name Apple gives a key (`AuthKey_<KEYID>.p8`), or null. */
export function keyIdFromPath(keyPath: string): string | null {
  return KEY_FILE_NAME.exec(keyPath)?.groups?.id ?? null;
}

export interface ProviderProblem {
  problem: string;
  /** Whether --apply must stop: the secret would not be used. */
  blocks: boolean;
}

/** What is wrong with the hosted Apple provider for the web, from config/auth's answer. */
export function appleProviderProblems(config: Readonly<Record<string, unknown>>): ProviderProblem[] {
  const ids = typeof config.external_apple_client_id === 'string' ? config.external_apple_client_id : '';
  const [first] = ids.split(',').map((id) => id.trim());
  return [
    ...(config.external_apple_enabled === true
      ? []
      : [{ problem: 'Apple sign-in is not enabled in Supabase yet', blocks: false }]),
    ...(first === APPLE_WEB_CLIENT_ID
      ? []
      : [{ problem: `the Apple provider's first client id is not ${APPLE_WEB_CLIENT_ID}`, blocks: true }]),
  ];
}

/** The SQL the owner runs when the script could not record the expiry itself. Values are the script's own. */
export function keyExpirySql(expiresAt: Date, recordedAt: Date): string {
  return `select nett.record_key_expiry('${KEY_EXPIRY_NAME}', '${expiresAt.toISOString()}'::timestamptz, '${recordedAt.toISOString()}'::timestamptz);`;
}

export interface ClientSecretRun {
  keyPath: string;
  /** Default: from the key file's name. */
  keyId?: string;
  teamId: string;
  projectRef: string;
  /** The owner's Management API token, read by private prompt. */
  accessToken: string;
  apply: boolean;
  now: Date;
  repoRoot: string;
  fetch: typeof fetch;
  /** One line of output (never a secret). */
  log: (line: string) => void;
}

type Outcome = 'dry_run' | 'recorded' | 'record_failed';

/** The Management API, answering a status and, for config/auth's read, the fields asked for only. */
function managementApi(run: ClientSecretRun): {
  appleProvider: () => Promise<Record<string, unknown>>;
  setSecret: (secret: string) => Promise<void>;
  recordExpiry: (expiresAt: Date) => Promise<boolean>;
} {
  const base = `${MANAGEMENT_API}/${run.projectRef}`;
  const headers = { authorization: `Bearer ${run.accessToken}`, 'content-type': 'application/json' };
  return {
    async appleProvider() {
      const response = await run.fetch(`${base}/config/auth`, { method: 'GET', headers });
      if (!response.ok) throw new Error(`GET config/auth: Supabase answered ${response.status}`);
      // A parse error can quote the answer, which holds the current secret: say only that it was not JSON.
      const body: unknown = await response.json().catch(() => {
        throw new Error('GET config/auth: Supabase answered with something that is not JSON');
      });
      const config =
        typeof body === 'object' && body !== null ? Object.fromEntries(Object.entries(body)) : {};
      // Only what the plan needs; the rest (the current secret among it) is dropped here.
      return {
        external_apple_enabled: config.external_apple_enabled,
        external_apple_client_id: config.external_apple_client_id,
      };
    },
    async setSecret(secret) {
      const response = await run.fetch(`${base}/config/auth`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ external_apple_secret: secret }),
      });
      await response.body?.cancel().catch(() => null);
      if (!response.ok) throw new Error(`PATCH config/auth: Supabase answered ${response.status}`);
    },
    async recordExpiry(expiresAt) {
      try {
        const response = await run.fetch(`${base}/database/query`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            query: 'select nett.record_key_expiry($1, $2::timestamptz, $3::timestamptz)',
            parameters: [KEY_EXPIRY_NAME, expiresAt.toISOString(), run.now.toISOString()],
          }),
        });
        await response.body?.cancel().catch(() => null);
        return response.ok;
      } catch {
        return false;
      }
    },
  };
}

/** Mints the secret and, with `apply`, sets it and records its expiry. What happened. */
export async function runClientSecret(run: ClientSecretRun): Promise<Outcome> {
  if (run.accessToken.trim() === '') throw new Error('set SUPABASE_ACCESS_TOKEN (by private prompt)');
  if (!PROJECT_REF.test(run.projectRef)) throw new Error('set SUPABASE_PROJECT_REF to the project ref');
  const keyId = run.keyId ?? keyIdFromPath(run.keyPath);
  if (keyId === null) throw new Error('pass --key-id: the key file is not named AuthKey_<KEYID>.p8');
  await assertOutsideRepository(run.keyPath, run.repoRoot);
  const key = { keyId, teamId: run.teamId, privateKeyPem: await readFile(run.keyPath, 'utf8') };
  const expiresAt = new Date(run.now.getTime() + SECRET_LIFETIME_DAYS * DAY_MS);
  const secret = await appleClientSecret(key, {
    clientId: APPLE_WEB_CLIENT_ID,
    now: run.now,
    lifetimeSeconds: SECRET_LIFETIME_DAYS * 86_400,
  });
  const api = managementApi(run);
  const problems = appleProviderProblems(await api.appleProvider());

  run.log('Sign in with Apple, web client secret (docs/sign-in-providers.md §3)');
  run.log(`  Project: ${run.projectRef}`);
  run.log(`  Services ID (sub): ${APPLE_WEB_CLIENT_ID}`);
  run.log(`  Key id: ${keyId}   Team id: ${run.teamId}`);
  run.log(
    `  Issued: ${run.now.toISOString()}   Expires: ${expiresAt.toISOString()} (${SECRET_LIFETIME_DAYS} days)`,
  );
  for (const { problem, blocks } of problems) run.log(`  ${blocks ? 'Stop' : 'Note'}: ${problem}`);

  if (!run.apply) {
    run.log(`Would set: external_apple_secret (a ${secret.length}-character JWT, never shown)`);
    run.log(`Would record: ${keyExpirySql(expiresAt, run.now)}`);
    run.log('Dry run: add --apply to write.');
    return 'dry_run';
  }
  const blocking = problems.find((p) => p.blocks);
  if (blocking !== undefined) throw new Error(`refusing to set the secret: ${blocking.problem}`);
  await api.setSecret(secret);
  run.log('Set external_apple_secret.');
  if (await api.recordExpiry(expiresAt)) {
    run.log(`Recorded its expiry (${expiresAt.toISOString()}) in nett.key_expiries.`);
    return 'recorded';
  }
  run.log('Could not record its expiry. Run this in the SQL editor so the admin panel warns in time:');
  run.log(`  ${keyExpirySql(expiresAt, run.now)}`);
  return 'record_failed';
}

async function main(args: readonly string[]): Promise<void> {
  const parsed = parseArgs(args);
  const outcome = await runClientSecret({
    ...parsed,
    keyId: parsed.keyId,
    projectRef: process.env.SUPABASE_PROJECT_REF ?? '',
    accessToken: process.env.SUPABASE_ACCESS_TOKEN ?? '',
    now: new Date(),
    repoRoot: REPO_ROOT,
    fetch: globalThis.fetch,
    log: (line) => {
      process.stdout.write(`${line}\n`);
    },
  });
  if (outcome === 'record_failed') process.exitCode = 1;
}

if (import.meta.main) {
  // oxlint-disable-next-line node/no-top-level-await -- a CLI entrypoint, never loaded with require()
  await main(process.argv.slice(2));
}
