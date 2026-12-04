/**
 * The domain cutover (D-106), run against a stub of the Management API: never production. The stub
 * keeps a project's auth config in memory, answers GET and PATCH like the real endpoint, and
 * records every request, so the tests see exactly what would be sent and printed.
 */
import { describe, expect, it } from 'vitest';
import {
  ALLOWED_CUTOVER_KEYS,
  ROLLBACK_KEYS,
  cutoverPlan,
  mergedList,
  redirectEntries,
  rollbackPatch,
  unapplied,
} from '../../../../scripts/auth/cutover-config.ts';
import type { CutoverPlan } from '../../../../scripts/auth/cutover-config.ts';
import { runCutover } from '../../../../scripts/auth/cutover.ts';
import type { CutoverIo } from '../../../../scripts/auth/cutover.ts';
import { readLocalEmail } from '../../../../scripts/auth/local-email.ts';

const ACCESS_TOKEN = 'sbp_test_access_token_0000000000';
const RESEND_KEY = 're_test_key_000000000000';
const REF = 'abcdefghijklmnopqrst';
const SENDER = { resendKey: RESEND_KEY, senderEmail: 'hello@nettledger.com', senderName: 'Nett' };

/** Production as it stands before the cutover (the parts the cutover reads or writes). */
function productionToday(): Record<string, unknown> {
  return {
    site_url: 'https://nett-ledger.vercel.app',
    uri_allow_list: 'nett://auth/callback',
    webauthn_rp_id: 'nett-ledger.vercel.app',
    webauthn_rp_origins: 'https://nett-ledger.vercel.app',
    passkey_enabled: true,
    rate_limit_email_sent: 2,
    smtp_max_frequency: 60,
    mailer_autoconfirm: false,
    mailer_secure_email_change_enabled: true,
    mailer_otp_length: 6,
    mailer_otp_exp: 900,
    smtp_host: null,
    smtp_port: null,
    smtp_user: null,
    smtp_pass: null,
    smtp_admin_email: null,
    smtp_sender_name: null,
  };
}

function urlOf(input: string | URL | Request): string {
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
}

function recordOf(body: BodyInit | null | undefined): Record<string, unknown> | null {
  if (typeof body !== 'string') return null;
  const parsed: unknown = JSON.parse(body);
  return typeof parsed === 'object' && parsed !== null ? Object.fromEntries(Object.entries(parsed)) : null;
}

/** The patch a plan would send, or its refusal. */
function sentBy(plan: CutoverPlan): Record<string, unknown> | string {
  return plan.ok ? plan.patch : plan.error;
}

interface Stub {
  io: CutoverIo;
  config: Record<string, unknown>;
  requests: { method: string; url: string; auth: string | null; body: Record<string, unknown> | null }[];
  printed: () => string;
  files: Map<string, string>;
}

function stub(env: Record<string, string | undefined>, config = productionToday()): Stub {
  const requests: Stub['requests'] = [];
  const out: string[] = [];
  const files = new Map<string, string>();
  const fakeFetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const body = recordOf(init?.body);
    requests.push({
      method: init?.method ?? 'GET',
      url: urlOf(input),
      auth: new Headers(init?.headers).get('authorization'),
      body,
    });
    if (body !== null) Object.assign(config, body);
    return Response.json(config);
  };
  const io: CutoverIo = {
    env: {
      SUPABASE_ACCESS_TOKEN: ACCESS_TOKEN,
      SUPABASE_PROJECT_REF: REF,
      NETT_SMTP_SENDER: 'hello@nettledger.com',
      NETT_MANAGEMENT_API_URL: 'http://127.0.0.1:9',
      HOME: '/home/owner',
      ...env,
    },
    fetch: fakeFetch,
    write: (text) => {
      out.push(text);
    },
    readLocal: async () => readLocalEmail(),
    readText: async (file) => files.get(file) ?? '',
    createText: async (file, text) => {
      if (files.has(file)) throw new Error('exists');
      files.set(file, text);
    },
    repoRoot: '/repo',
  };
  return { io, config, requests, printed: () => out.join(''), files };
}

describe('the cutover patch (pure)', () => {
  it('adds both domains’ redirect globs and both passkey origins, keeping what the project has', () => {
    expect({
      entries: redirectEntries(),
      merged: mergedList(' nett://auth/callback, https://a.example ,', ['https://a.example', 'b']),
      fromNothing: mergedList(null, ['x']),
    }).toStrictEqual({
      entries: [
        'https://nettledger.com/auth/continue**',
        'https://nettledger.com/auth/callback**',
        'https://nett-ledger.vercel.app/auth/continue**',
        'https://nett-ledger.vercel.app/auth/callback**',
      ],
      merged: 'nett://auth/callback,https://a.example,b',
      fromNothing: 'x',
    });
  });

  it('refuses when the RP ID is not the legacy host: it never moves it (D-104)', async () => {
    const { patch } = await readLocalEmail();
    const plan = cutoverPlan(patch, SENDER, { ...productionToday(), webauthn_rp_id: 'nettledger.com' });
    expect(sentBy(plan)).toMatch(/never moves the RP ID/u);
  });

  it.each(['hello@nett-ledger.vercel.app', 'hello@gmail.com', 'nettledger.com@evil.example'])(
    'refuses a sender off the Resend domain: %s',
    async (senderEmail) => {
      const { patch } = await readLocalEmail();
      const plan = cutoverPlan(patch, { ...SENDER, senderEmail }, productionToday());
      expect(sentBy(plan)).toMatch(/must be an address on nettledger\.com/u);
    },
  );

  it('sends only allowed keys, never the RP ID, and pins what the emails promise', async () => {
    const { patch } = await readLocalEmail();
    const sent = sentBy(
      cutoverPlan(patch, { ...SENDER, senderEmail: 'hello@mail.nettledger.com' }, productionToday()),
    );
    expect(Object.keys(sent).filter((key) => !ALLOWED_CUTOVER_KEYS.has(key))).toStrictEqual([]);
    expect(sent).not.toHaveProperty('webauthn_rp_id');
    expect(sent).toMatchObject({
      site_url: 'https://nettledger.com',
      smtp_host: 'smtp.resend.com',
      smtp_port: '465',
      smtp_user: 'resend',
      smtp_admin_email: 'hello@mail.nettledger.com',
      smtp_sender_name: 'Nett',
      smtp_max_frequency: 60,
      rate_limit_email_sent: 3,
      mailer_autoconfirm: false,
      mailer_secure_email_change_enabled: true,
      uri_allow_list: ['nett://auth/callback', ...redirectEntries()].join(','),
      webauthn_rp_origins: 'https://nett-ledger.vercel.app,https://nettledger.com',
    });
  });

  it('rolls back every saved key but the secret and the templates, null where there was none', () => {
    expect({
      secret: ROLLBACK_KEYS.includes('smtp_pass'),
      templates: ROLLBACK_KEYS.some((key) => key.startsWith('mailer_templates_')),
      chosen: rollbackPatch({ site_url: 'https://nett-ledger.vercel.app', smtp_host: null }, [
        'site_url',
        'smtp_host',
      ]),
      refused: rollbackPatch({}, ['smtp_pass']),
    }).toStrictEqual({
      secret: false,
      templates: false,
      chosen: { ok: true, patch: { site_url: 'https://nett-ledger.vercel.app', smtp_host: null } },
      refused: { ok: false, error: 'cannot roll back: smtp_pass' },
    });
  });

  it('reads back every sent key but the secret, numbers as the API echoes them', () => {
    expect(unapplied({ a: 1, b: 'x', smtp_pass: 's' }, { a: '1', b: 'y', smtp_pass: '' })).toStrictEqual([
      'b',
    ]);
  });
});

describe('the cutover command, against a stub of the Management API', () => {
  it('dry run: reads once, writes nothing, prints the diff and never a secret', async () => {
    const s = stub({ RESEND_API_KEY: RESEND_KEY });
    await expect(runCutover([], s.io)).resolves.toBe(0);
    expect(s.requests.map((r) => [r.method, r.url, r.auth])).toStrictEqual([
      ['GET', `http://127.0.0.1:9/v1/projects/${REF}/config/auth`, `Bearer ${ACCESS_TOKEN}`],
    ]);
    const printed = s.printed();
    expect({
      dryRun: printed.includes('dry run'),
      siteUrl: printed.includes('~ site_url: "https://nett-ledger.vercel.app" -> "https://nettledger.com"'),
      secret: printed.includes('~ smtp_pass: (secret) set'),
      rpId: printed.includes('stays nett-ledger.vercel.app'),
      limit: printed.includes('3 an hour, at most 78 a UTC day and 2328 a month'),
      leaks: [printed.includes(RESEND_KEY), printed.includes(ACCESS_TOKEN)],
    }).toStrictEqual({
      dryRun: true,
      siteUrl: true,
      secret: true,
      rpId: true,
      limit: true,
      leaks: [false, false],
    });
  });

  it('notes when the app’s redirect is missing from the allow-list (its links would lose via=app)', async () => {
    const missing = stub({ RESEND_API_KEY: RESEND_KEY }, { ...productionToday(), uri_allow_list: '' });
    const present = stub({ RESEND_API_KEY: RESEND_KEY });
    await Promise.all([runCutover([], missing.io), runCutover([], present.io)]);
    expect([
      missing.printed().includes('is not on the redirect allow-list'),
      present.printed().includes('is not on the redirect allow-list'),
    ]).toStrictEqual([true, false]);
  });

  it('dry run works before the Resend key exists, and --apply then refuses', async () => {
    const dry = stub({});
    await expect(runCutover([], dry.io)).resolves.toBe(0);
    expect(dry.printed()).toContain('RESEND_API_KEY is not set');
    const apply = stub({});
    await expect(runCutover(['--apply', '--before-file', '/home/owner/before.json'], apply.io)).resolves.toBe(
      1,
    );
    expect(apply.requests.map((r) => r.method)).toStrictEqual(['GET']);
  });

  it('--apply saves the before-values outside the repo, patches once, and reads back', async () => {
    const s = stub({ RESEND_API_KEY: RESEND_KEY });
    await expect(runCutover(['--apply', '--before-file', '~/nett-cutover/before.json'], s.io)).resolves.toBe(
      0,
    );
    const saved: unknown = JSON.parse(String(s.files.get('/home/owner/nett-cutover/before.json')));
    expect({
      methods: s.requests.map((r) => r.method),
      patched: s.requests[1]?.body,
      saved,
    }).toMatchObject({
      methods: ['GET', 'PATCH', 'GET'],
      patched: { smtp_pass: RESEND_KEY, site_url: 'https://nettledger.com' },
      saved: { site_url: 'https://nett-ledger.vercel.app', rate_limit_email_sent: 2 },
    });
    expect(saved).not.toHaveProperty('smtp_pass');
    expect(s.printed()).toContain('read back as sent');
    expect(s.printed()).not.toContain(RESEND_KEY);
  });

  it('--without-passkey-origins sends everything but the passkey origins', async () => {
    const s = stub({ RESEND_API_KEY: RESEND_KEY });
    await expect(
      runCutover(['--apply', '--before-file', '/home/owner/b.json', '--without-passkey-origins'], s.io),
    ).resolves.toBe(0);
    expect(s.requests[1]?.body).toMatchObject({ site_url: 'https://nettledger.com' });
    expect(s.requests[1]?.body).not.toHaveProperty('webauthn_rp_origins');
  });

  it('--apply refuses a before-file inside the repo, or without one, before writing anything', async () => {
    const inside = stub({ RESEND_API_KEY: RESEND_KEY });
    const missing = stub({ RESEND_API_KEY: RESEND_KEY });
    await expect(
      Promise.all([
        runCutover(['--apply', '--before-file', '/repo/before.json'], inside.io),
        runCutover(['--apply'], missing.io),
      ]),
    ).resolves.toStrictEqual([1, 1]);
    expect([...inside.requests, ...missing.requests].map((r) => r.method)).toStrictEqual(['GET', 'GET']);
  });

  it('says so when the project reads back differently from what was sent', async () => {
    const s = stub({ RESEND_API_KEY: RESEND_KEY });
    const answer = s.io.fetch;
    s.io.fetch = async (input, init) => {
      const res = await answer(input, init);
      s.config.site_url = 'https://nett-ledger.vercel.app';
      return res;
    };
    await expect(runCutover(['--apply', '--before-file', '/tmp/x/before.json'], s.io)).resolves.toBe(1);
    expect(s.printed()).toContain('read back differently: site_url');
  });

  it('redacts a secret an error body echoes', async () => {
    const s = stub({ RESEND_API_KEY: RESEND_KEY });
    s.io.fetch = async () => new Response(`bad token ${ACCESS_TOKEN}`, { status: 401 });
    await expect(runCutover([], s.io)).resolves.toBe(1);
    expect(s.printed()).toContain('401 bad token <redacted>');
  });

  it('never talks to a Management API other than Supabase’s or a local stub', async () => {
    const s = stub({ RESEND_API_KEY: RESEND_KEY, NETT_MANAGEMENT_API_URL: 'https://evil.example' });
    await expect(runCutover([], s.io)).resolves.toBe(1);
    expect(s.requests).toStrictEqual([]);
  });

  it('--rollback restores the saved values: a dry run first, then only the chosen keys', async () => {
    const s = stub({ RESEND_API_KEY: RESEND_KEY });
    await runCutover(['--apply', '--before-file', '/home/owner/before.json'], s.io);
    s.requests.length = 0;
    await expect(runCutover(['--rollback', '/home/owner/before.json'], s.io)).resolves.toBe(0);
    expect(s.printed()).toContain('~ site_url: "https://nettledger.com" -> "https://nett-ledger.vercel.app"');
    await expect(
      runCutover(['--rollback', '/home/owner/before.json', '--keys', 'site_url', '--apply'], s.io),
    ).resolves.toBe(0);
    expect({
      methods: s.requests.map((r) => r.method),
      restored: s.requests.at(-1)?.body,
      siteUrl: s.config.site_url,
    }).toStrictEqual({
      methods: ['GET', 'GET', 'PATCH'],
      restored: { site_url: 'https://nett-ledger.vercel.app' },
      siteUrl: 'https://nett-ledger.vercel.app',
    });
  });
});
