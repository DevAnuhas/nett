/**
 * Renewing the web's Sign in with Apple client secret (scripts/auth/apple-client-secret.ts,
 * docs/sign-in-providers.md §3, D-185): a five-month ES256 secret for the Services ID, set through
 * the Management API only with --apply, its expiry recorded in nett.key_expiries through the
 * Management API's SQL endpoint (or printed for the owner when that fails). It never prints the
 * secret or the access token. A scripted fetch stands in for the Management API; the key is made for
 * the test.
 */
// oxlint-disable-next-line import/no-nodejs-modules -- the script reads a key file; the tests write one
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
// oxlint-disable-next-line import/no-nodejs-modules -- see above
import { tmpdir } from 'node:os';
// oxlint-disable-next-line import/no-nodejs-modules -- see above
import path from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { base64UrlDecode } from '../../../server/src/auth/base64url.ts';
import {
  KEY_EXPIRY_NAME,
  SECRET_LIFETIME_DAYS,
  appleProviderProblems,
  keyExpirySql,
  keyIdFromPath,
  parseArgs,
  runClientSecret,
} from '../../../../scripts/auth/apple-client-secret.ts';
import type { ClientSecretRun } from '../../../../scripts/auth/apple-client-secret.ts';

const REPO = decodeURIComponent(new URL('../../../../', import.meta.url).pathname).replace(/\/$/u, '');
const NOW = new Date('2026-12-10T06:00:00.000Z');
const IAT = Math.floor(NOW.getTime() / 1000);
const DAY_SECONDS = 86_400;
const KEY_ID = 'ABC123DEFG';
const TEAM_ID = 'TEAM123456';
const TOKEN = 'sbp_sample0123456789abcdef0123456789abcdef';
const REF = 'sampleprojectref0000';
const API = `https://api.supabase.com/v1/projects/${REF}`;
const SERVICES_ID = 'com.nettsavings.app.web';

interface Sent {
  method: string;
  url: string;
  auth: string | null;
  body: Record<string, unknown> | null;
}

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
}

function bodyOf(init: RequestInit | undefined): Record<string, unknown> | null {
  if (typeof init?.body !== 'string') return null;
  const value: unknown = JSON.parse(init.body);
  return typeof value === 'object' && value !== null ? Object.fromEntries(Object.entries(value)) : null;
}

/** The Management API as scripted: config/auth GET and PATCH, database/query POST. */
function managementApi(
  opts: { clientIds?: string; enabled?: boolean; patchStatus?: number; queryStatus?: number } = {},
): { fetch: typeof fetch; sent: Sent[] } {
  const sent: Sent[] = [];
  const scripted = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const method = init?.method ?? 'GET';
    const url = urlOf(input);
    sent.push({ method, url, auth: new Headers(init?.headers).get('authorization'), body: bodyOf(init) });
    if (url === `${API}/config/auth` && method === 'GET') {
      return Response.json({
        external_apple_enabled: opts.enabled ?? true,
        external_apple_client_id: opts.clientIds ?? `${SERVICES_ID},com.nettsavings.app`,
        external_apple_secret: 'the-current-secret-never-printed',
      });
    }
    if (url === `${API}/config/auth` && method === 'PATCH') {
      const status = opts.patchStatus ?? 200;
      return Response.json({ external_apple_secret: 'echoed-secret-never-printed' }, { status });
    }
    if (url === `${API}/database/query` && method === 'POST') {
      return Response.json([], { status: opts.queryStatus ?? 201 });
    }
    return new Response('not found', { status: 404 });
  });
  return { fetch: scripted, sent };
}

function pem(der: Uint8Array): string {
  let text = '';
  for (const byte of der) text += String.fromCodePoint(byte);
  const lines = btoa(text).match(/.{1,64}/gu) ?? [];
  return `-----BEGIN PRIVATE KEY-----\n${lines.join('\n')}\n-----END PRIVATE KEY-----\n`;
}

interface KeyFile {
  keyPath: string;
  publicKey: CryptoKey;
}

/** A Sign in with Apple key file, as Apple names it, in a folder outside the repository. */
async function keyFile(name = `AuthKey_${KEY_ID}.p8`): Promise<KeyFile> {
  const dir = await mkdtemp(path.join(tmpdir(), 'nett-apple-key-'));
  onTestFinished(async () => rm(dir, { recursive: true, force: true }));
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
    'verify',
  ]);
  const keyPath = path.join(dir, name);
  await writeFile(keyPath, pem(new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey))));
  return { keyPath, publicKey: pair.publicKey };
}

function jsonPart(part: string): Record<string, unknown> {
  const value: unknown = JSON.parse(new TextDecoder().decode(base64UrlDecode(part)));
  return typeof value === 'object' && value !== null ? Object.fromEntries(Object.entries(value)) : {};
}

async function verified(
  jwt: string,
  publicKey: CryptoKey,
): Promise<{ claims: Record<string, unknown>; ok: boolean }> {
  const [header = '', claims = '', signature = ''] = jwt.split('.');
  const ok = await crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    publicKey,
    base64UrlDecode(signature),
    new TextEncoder().encode(`${header}.${claims}`),
  );
  return { claims: jsonPart(claims), ok };
}

/** A run with the key file, the scripted API and the output collected. */
function runWith(
  key: KeyFile,
  api: { fetch: typeof fetch },
  over: Partial<ClientSecretRun> = {},
): { run: () => Promise<string>; lines: string[] } {
  const lines: string[] = [];
  return {
    lines,
    run: async () =>
      runClientSecret({
        keyPath: key.keyPath,
        teamId: TEAM_ID,
        projectRef: REF,
        accessToken: TOKEN,
        apply: false,
        now: NOW,
        repoRoot: REPO,
        fetch: api.fetch,
        log: (line) => {
          lines.push(line);
        },
        ...over,
      }),
  };
}

/** The one PATCH the run sent, or a failure: the test needs one to go on. */
function thePatch(sent: readonly Sent[]): { auth: string | null; body: Record<string, unknown> } {
  const patch = sent.find((s) => s.method === 'PATCH');
  if (patch?.body === null || patch?.body === undefined) throw new Error('no PATCH was sent');
  return { auth: patch.auth, body: patch.body };
}

/** The secret the run PATCHed, or a failure: the test needs one to go on. */
function patchedSecret(sent: readonly Sent[]): string {
  const patch = sent.find((s) => s.method === 'PATCH');
  const secret = patch?.body?.external_apple_secret;
  if (typeof secret !== 'string') throw new TypeError('no secret was sent');
  return secret;
}

function leaks(lines: readonly string[], secrets: readonly string[]): string[] {
  const text = lines.join('\n');
  return secrets.filter((secret) => text.includes(secret));
}

describe('apple-client-secret: a dry run', () => {
  it('reads the Apple provider and shows the plan, writing nothing', async () => {
    const key = await keyFile();
    const api = managementApi();
    const { run, lines } = runWith(key, api);
    await expect(run()).resolves.toBe('dry_run');
    expect(api.sent.map((s) => `${s.method} ${s.url}`)).toStrictEqual([`GET ${API}/config/auth`]);
    const text = lines.join('\n');
    expect(
      [SERVICES_ID, KEY_ID, TEAM_ID, '2027-05-09T06:00:00.000Z', '--apply'].filter((s) => !text.includes(s)),
    ).toStrictEqual([]);
    expect(leaks(lines, [TOKEN, 'the-current-secret-never-printed', 'eyJ'])).toStrictEqual([]);
  });

  it('reports an Apple provider whose first client id is not the Services ID', async () => {
    const key = await keyFile();
    const { run, lines } = runWith(key, managementApi({ clientIds: `com.nettsavings.app,${SERVICES_ID}` }));
    await expect(run()).resolves.toBe('dry_run');
    expect(lines.join('\n')).toContain('first client id');
  });
});

describe('apple-client-secret with --apply', () => {
  it('sets a five-month ES256 secret for the Services ID, and only that key', async () => {
    const key = await keyFile();
    const api = managementApi();
    const { run } = runWith(key, api, { apply: true });
    await expect(run()).resolves.toBe('recorded');
    const patch = thePatch(api.sent);
    expect({ keys: Object.keys(patch.body), auth: patch.auth }).toStrictEqual({
      keys: ['external_apple_secret'],
      auth: `Bearer ${TOKEN}`,
    });
    const { claims, ok } = await verified(patchedSecret(api.sent), key.publicKey);
    expect({ claims, ok }).toStrictEqual({
      claims: {
        iss: TEAM_ID,
        iat: IAT,
        exp: IAT + SECRET_LIFETIME_DAYS * DAY_SECONDS,
        aud: 'https://appleid.apple.com',
        sub: SERVICES_ID,
      },
      ok: true,
    });
  });

  it('records the expiry after the secret is set, with bound values', async () => {
    const key = await keyFile();
    const api = managementApi();
    const { run } = runWith(key, api, { apply: true });
    await run();
    expect(api.sent.map((s) => s.method)).toStrictEqual(['GET', 'PATCH', 'POST']);
    const query = api.sent.find((s) => s.method === 'POST');
    expect(query?.body).toStrictEqual({
      query: 'select nett.record_key_expiry($1, $2::timestamptz, $3::timestamptz)',
      parameters: [KEY_EXPIRY_NAME, '2027-05-09T06:00:00.000Z', NOW.toISOString()],
    });
  });

  it('never prints the secret, the access token or what Supabase echoes', async () => {
    const key = await keyFile();
    const api = managementApi();
    const { run, lines } = runWith(key, api, { apply: true });
    await run();
    expect(
      leaks(lines, [patchedSecret(api.sent), TOKEN, 'echoed-secret-never-printed', 'eyJ']),
    ).toStrictEqual([]);
  });

  it('prints the SQL for the owner when the expiry cannot be recorded, and says so', async () => {
    const key = await keyFile();
    const api = managementApi({ queryStatus: 500 });
    const { run, lines } = runWith(key, api, { apply: true });
    await expect(run()).resolves.toBe('record_failed');
    expect(lines.join('\n')).toContain(keyExpirySql(new Date('2027-05-09T06:00:00.000Z'), NOW));
    expect(leaks(lines, [patchedSecret(api.sent), TOKEN])).toStrictEqual([]);
  });

  it('records nothing when Supabase refuses the secret, and never quotes its answer', async () => {
    const key = await keyFile();
    const api = managementApi({ patchStatus: 400 });
    const { run } = runWith(key, api, { apply: true });
    const message = await run().catch(String);
    expect({ message, methods: api.sent.map((s) => s.method) }).toStrictEqual({
      message: 'Error: PATCH config/auth: Supabase answered 400',
      methods: ['GET', 'PATCH'],
    });
  });

  it('never quotes an answer it cannot read', async () => {
    const key = await keyFile();
    const api = {
      fetch: vi.fn<typeof globalThis.fetch>(
        async () => new Response('secret-in-a-broken-answer {', { status: 200 }),
      ),
    };
    const message = await runWith(key, api, { apply: true }).run().catch(String);
    expect(message).toBe('Error: GET config/auth: Supabase answered with something that is not JSON');
  });

  it('refuses to set a secret the Apple provider would not use, and writes nothing', async () => {
    const key = await keyFile();
    const api = managementApi({ clientIds: 'com.nettsavings.app' });
    const { run } = runWith(key, api, { apply: true });
    await expect(run()).rejects.toThrow(/first client id/u);
    expect(api.sent.map((s) => s.method)).toStrictEqual(['GET']);
  });
});

describe('apple-client-secret: its inputs', () => {
  it('reads the key id from the file name Apple gives the key, or the flag', async () => {
    expect([
      keyIdFromPath('/keys/AuthKey_ABC123DEFG.p8'),
      keyIdFromPath('/keys/key.p8'),
      keyIdFromPath('/keys/AuthKey_abc.p8'),
    ]).toStrictEqual(['ABC123DEFG', null, null]);
    const key = await keyFile('sign-in.p8');
    const api = managementApi();
    await expect(runWith(key, api).run()).rejects.toThrow(/--key-id/u);
    await expect(runWith(key, api, { keyId: KEY_ID }).run()).resolves.toBe('dry_run');
  });

  it('refuses a key file inside a repository, before calling anything', async () => {
    const key = await keyFile();
    const api = managementApi();
    const inside = { keyPath: path.join(REPO, `AuthKey_${KEY_ID}.p8`) };
    await expect(runWith({ ...key, ...inside }, api).run()).rejects.toThrow(/inside a repository/u);
    expect(api.sent).toStrictEqual([]);
  });

  it('refuses a missing access token or project ref, before calling anything', async () => {
    const key = await keyFile();
    const api = managementApi();
    await expect(runWith(key, api, { accessToken: '' }).run()).rejects.toThrow(/SUPABASE_ACCESS_TOKEN/u);
    await expect(runWith(key, api, { projectRef: 'not a ref' }).run()).rejects.toThrow(
      /SUPABASE_PROJECT_REF/u,
    );
    expect(api.sent).toStrictEqual([]);
  });

  it('parses the command line: the key path, optional ids and --apply', () => {
    expect([
      parseArgs(['--key', '/k/AuthKey_ABC123DEFG.p8']),
      parseArgs(['--key', '/k/key.p8', '--key-id', KEY_ID, '--team-id', TEAM_ID, '--apply']),
    ]).toStrictEqual([
      { keyPath: '/k/AuthKey_ABC123DEFG.p8', keyId: undefined, teamId: 'FMS4W53T57', apply: false },
      { keyPath: '/k/key.p8', keyId: KEY_ID, teamId: TEAM_ID, apply: true },
    ]);
    expect(() => parseArgs([])).toThrow(/usage/u);
    expect(() => parseArgs(['--key', '/k/a.p8', '--secret', 'x'])).toThrow(/usage/u);
  });

  it('finds what is wrong with the Apple provider for the web', () => {
    expect([
      appleProviderProblems({
        external_apple_enabled: true,
        external_apple_client_id: `${SERVICES_ID},com.nettsavings.app`,
      }),
      appleProviderProblems({ external_apple_enabled: false, external_apple_client_id: SERVICES_ID }),
      appleProviderProblems({ external_apple_enabled: true, external_apple_client_id: '' }),
    ]).toStrictEqual([
      [],
      [{ problem: 'Apple sign-in is not enabled in Supabase yet', blocks: false }],
      [{ problem: `the Apple provider's first client id is not ${SERVICES_ID}`, blocks: true }],
    ]);
  });
});
