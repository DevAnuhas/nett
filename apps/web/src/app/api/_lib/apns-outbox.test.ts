import { describe, expect, it, vi } from 'vitest';
import type { Fetch } from '@nett/app-api/apns.ts';
import { parseServerEnv } from '@/env';
import { sandboxOutboxSender } from './apns-outbox';

function production() {
  return parseServerEnv({
    NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:1',
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'synthetic-publishable',
    SUPABASE_SECRET_KEY: 'synthetic-secret',
    DATABASE_URL: 'postgresql://nett_app@127.0.0.1:1/postgres',
    VERCEL_ENV: 'production',
    NETT_APNS: 'owner-sandbox',
    APNS_TEAM_ID: 'FAKETEAM01',
    APNS_KEY_ID: 'FAKEKEY001',
    APNS_PRIVATE_KEY: 'synthetic BEGIN PRIVATE KEY marker',
    APNS_TOPIC: 'com.arnoandco.nett',
    APNS_OUTBOX_OWNER_ID: crypto.randomUUID(),
    APNS_OUTBOX_BINDING_ID: crypto.randomUUID(),
    APNS_OUTBOX_SESSION_ID: crypto.randomUUID(),
    APNS_OUTBOX_ACTIVE_FROM: '2026-12-09T04:00:00.000Z',
  });
}

async function syntheticKey(): Promise<string> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
    'verify',
  ]);
  const der = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  return `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCodePoint(...der))}\n-----END PRIVATE KEY-----`;
}

async function makeSender(fetch: Fetch) {
  const sender = sandboxOutboxSender({ ...production(), APNS_PRIVATE_KEY: await syntheticKey() }, fetch);
  if (sender === null) throw new Error('synthetic sender did not configure');
  return sender;
}

describe('configured sandbox outbox', () => {
  it.each([
    { NETT_APNS: undefined },
    { NETT_APNS: 'canary' },
    { NETT_APNS: 'on' },
    { VERCEL_ENV: 'preview' },
    { APNS_OUTBOX_SESSION_ID: undefined },
    { APNS_OUTBOX_ACTIVE_FROM: undefined },
    { APNS_OUTBOX_ACTIVE_FROM: '2026-12-09' },
    { APNS_OUTBOX_ACTIVE_FROM: '2026-12-09T04:00:00Z' },
    { APNS_OUTBOX_ACTIVE_FROM: '2026-12-09T04:00:00.123456Z' },
    { APNS_OUTBOX_ACTIVE_FROM: '2026-12-09T04:00:00.123+00:00' },
    { APNS_TOPIC: 'org.example.wrong' },
    { APNS_PRIVATE_KEY: undefined },
  ])('fails closed for %o', (patch) => {
    const fetch = vi.fn<Fetch>();
    expect(sandboxOutboxSender({ ...production(), ...patch }, fetch)).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('retains the alert for retry when the configured key cannot sign', async () => {
    const fetch = vi.fn<Fetch>();
    const sender = sandboxOutboxSender(production(), fetch);
    const request = sender?.send(
      'ab'.repeat(32),
      {
        id: crypto.randomUUID(),
        kind: 'digest',
        title: 'Sample digest',
        body: 'Two questions.',
        url: '/questions',
      },
      { urgency: 'normal' },
    );
    await expect(request).resolves.toStrictEqual({ status: 'retry' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('sends a masked outbox payload to the sandbox topic and classifies 429, 410 and ambiguity', async () => {
    const invalidatedAt = 1_796_790_000_000;
    const fetch = vi
      .fn<Fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 429 }))
      .mockResolvedValueOnce(
        Response.json({ reason: 'Unregistered', timestamp: invalidatedAt }, { status: 410 }),
      )
      .mockRejectedValueOnce(new Error('synthetic response lost'))
      .mockResolvedValue(new Response(null, { status: 200 }));
    const sender = await makeSender(fetch);
    const id = crypto.randomUUID();
    const token = 'ab'.repeat(32);
    const alert = {
      id,
      kind: 'digest',
      title: 'Sample digest 1234567890',
      body: 'Two questions waiting.',
      url: '/questions',
    };
    const send = async () => sender.send(token, alert, { urgency: 'normal', topic: 'digest' });
    const results = [await send(), await send(), await send(), await send()];
    expect(results).toStrictEqual([
      { status: 'retry' },
      { status: 'retired', invalidatedAt },
      { status: 'uncertain' },
      { status: 'accepted' },
    ]);
    const url = fetch.mock.calls[0]?.[0];
    const request = fetch.mock.calls[0]?.[1];
    expect(url).toBe(`https://api.sandbox.push.apple.com/3/device/${token}`);
    const headers = new Headers(request?.headers);
    expect(Object.fromEntries(headers)).toMatchObject({
      'apns-topic': 'com.arnoandco.nett',
      'apns-id': id,
      'apns-collapse-id': 'digest',
      'apns-priority': '5',
    });
    expect(request?.body).not.toContain('1234567890');
  });
});
