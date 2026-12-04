/**
 * APNs (docs/ios/ARCHITECTURE.md §8, docs/ios/PUSH.md): the provider JWT verifies with jose
 * against the public half of a generated P-256 key, the payload never carries SMS text, account
 * numbers or outside links, and the send call is exactly what Apple expects (fake fetch).
 */
import { decodeProtectedHeader, jwtVerify } from 'jose';
import { describe, expect, it } from 'vitest';
import {
  APNS_HOSTS,
  APNS_TOPIC,
  MAX_PAYLOAD_BYTES,
  PROVIDER_TOKEN_TTL_MS,
  apnsConfigFrom,
  apnsPayload,
  apnsResult,
  payloadSize,
  pemToDer,
  providerTokens,
  sendApns,
  signProviderToken,
} from '../../src/apns.ts';
import type { ApnsConfig, Fetch } from '../../src/apns.ts';

const TEAM = 'AB12CD34EF';
const KEY_ID = 'ZY98XW76VU';
const DEVICE = 'a1'.repeat(32);
const NOW = new Date('2026-12-04T10:00:00Z');

function pem(der: ArrayBuffer): string {
  const b64 = btoa(String.fromCodePoint(...new Uint8Array(der)));
  const lines = b64.match(/.{1,64}/gu) ?? [];
  return `-----BEGIN PRIVATE KEY-----\n${lines.join('\n')}\n-----END PRIVATE KEY-----\n`;
}

async function signingSetup(): Promise<{ config: ApnsConfig; publicKey: CryptoKey }> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
    'verify',
  ]);
  const der = await crypto.subtle.exportKey('pkcs8', pair.privateKey);
  return {
    config: { teamId: TEAM, keyId: KEY_ID, privateKey: pem(der), topic: APNS_TOPIC },
    publicKey: pair.publicKey,
  };
}

interface Sent {
  url: string;
  method: string | undefined;
  headers: RequestInit['headers'];
  body: unknown;
}

/** A fetch that records calls and answers with `res`. */
function fakeFetch(res: () => Response): { fetch: Fetch; sent: Sent[] } {
  const sent: Sent[] = [];
  return {
    sent,
    fetch: async (url, init) => {
      const body = typeof init.body === 'string' ? (JSON.parse(init.body) as unknown) : null;
      sent.push({ url, method: init.method, headers: init.headers, body });
      return res();
    },
  };
}

/** A fetch whose connection always fails. */
const failingFetch: Fetch = async () => {
  throw new TypeError('connection reset');
};

/** apnsResult of a response with this status and APNs reason. */
async function answer(status: number, reason?: string) {
  return apnsResult(new Response(reason === undefined ? null : JSON.stringify({ reason }), { status }));
}

describe('apnsConfigFrom', () => {
  const env = {
    APNS_TEAM_ID: TEAM,
    APNS_KEY_ID: KEY_ID,
    APNS_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----',
  };

  it('is off unless NETT_APNS is exactly on', () => {
    expect(apnsConfigFrom(env)).toBeNull();
    expect(apnsConfigFrom({ ...env, NETT_APNS: 'off' })).toBeNull();
    expect(apnsConfigFrom({ ...env, NETT_APNS: 'true' })).toBeNull();
    expect(apnsConfigFrom({ ...env, NETT_APNS: null })).toBeNull();
  });

  it('on: reads every variable, the topic defaulting to the app bundle id', () => {
    expect(apnsConfigFrom({ ...env, NETT_APNS: 'on' })).toStrictEqual({
      teamId: TEAM,
      keyId: KEY_ID,
      privateKey: env.APNS_PRIVATE_KEY,
      topic: 'com.arnoandco.nett',
    });
    expect(apnsConfigFrom({ ...env, NETT_APNS: 'on', APNS_TOPIC: 'com.example.other' })?.topic).toBe(
      'com.example.other',
    );
  });

  it('on but half configured: fails loudly', () => {
    expect(() => apnsConfigFrom({ ...env, NETT_APNS: 'on', APNS_TEAM_ID: 'short' })).toThrow('APNS_TEAM_ID');
    expect(() => apnsConfigFrom({ ...env, NETT_APNS: 'on', APNS_KEY_ID: undefined })).toThrow('APNS_KEY_ID');
    expect(() => apnsConfigFrom({ ...env, NETT_APNS: 'on', APNS_PRIVATE_KEY: 'secret' })).toThrow(
      'APNS_PRIVATE_KEY',
    );
  });
});

describe('the provider token', () => {
  it('is an ES256 JWT with kid = key id, iss = team id and iat = now, verifiable with the public key', async () => {
    const { config, publicKey } = await signingSetup();
    const token = await signProviderToken(config, NOW);
    expect(decodeProtectedHeader(token)).toStrictEqual({ alg: 'ES256', kid: KEY_ID });
    const { payload } = await jwtVerify(token, publicKey, {
      algorithms: ['ES256'],
      currentDate: NOW,
    });
    expect(payload).toStrictEqual({ iss: TEAM, iat: Math.floor(NOW.getTime() / 1000) });
  });

  it(String.raw`reads a key whose newlines arrived as \n escapes (env files)`, async () => {
    const { config, publicKey } = await signingSetup();
    const escaped = { ...config, privateKey: config.privateKey.replaceAll('\n', String.raw`\n`) };
    const token = await signProviderToken(escaped, NOW);
    await expect(jwtVerify(token, publicKey, { currentDate: NOW })).resolves.toBeDefined();
    expect(pemToDer(escaped.privateKey)).toStrictEqual(pemToDer(config.privateKey));
  });

  it('is reused for under 50 minutes, then renewed; reset forgets it', async () => {
    const { config } = await signingSetup();
    const tokens = providerTokens(config);
    const first = await tokens.current(NOW);
    const later = new Date(NOW.getTime() + PROVIDER_TOKEN_TTL_MS - 1000);
    await expect(tokens.current(later)).resolves.toBe(first);
    const renewed = await tokens.current(new Date(NOW.getTime() + PROVIDER_TOKEN_TTL_MS));
    expect(renewed).not.toBe(first);
    tokens.reset();
    await expect(tokens.current(new Date(NOW.getTime() + PROVIDER_TOKEN_TTL_MS))).resolves.not.toBe(renewed);
  });

  it('is renewed when the clock goes backwards', async () => {
    const { config } = await signingSetup();
    const tokens = providerTokens(config);
    const first = await tokens.current(NOW);
    await expect(tokens.current(new Date(NOW.getTime() - 60_000))).resolves.not.toBe(first);
  });
});

describe('apnsPayload', () => {
  const base = {
    kind: 'question',
    title: 'Rs 850.00 at SAMPLE CAFE',
    body: 'What was it?',
    url: '/questions?q=1',
  };

  it('builds an alert with sound, thread id and the in-app url', () => {
    expect(apnsPayload(base)).toStrictEqual({
      aps: {
        alert: { title: 'Rs 850.00 at SAMPLE CAFE', body: 'What was it?' },
        sound: 'default',
        'thread-id': 'question',
      },
      url: '/questions?q=1',
    });
  });

  it('masks account and card numbers in title and body', () => {
    const payload = apnsPayload({
      ...base,
      title: 'Card 4111 1111 1111 1234 used',
      body: 'Account 8000000001 was debited',
    });
    expect(payload.aps.alert.title).toBe('Card ••••1234 used');
    expect(payload.aps.alert.body).toBe('Account ••••0001 was debited');
  });

  it('leaves out a url that is not an in-app path', () => {
    for (const url of [
      'https://evil.example/',
      '//evil.example/x',
      String.raw`/\evil.example`,
      'mailto:someone@example.test',
      null,
    ]) {
      expect(apnsPayload({ ...base, url })).not.toHaveProperty('url');
    }
  });

  it('collapses whitespace and caps title and body to the outbox limits', () => {
    const payload = apnsPayload({ ...base, title: `a\n\n${'t'.repeat(300)}`, body: 'b'.repeat(900) });
    expect(payload.aps.alert.title).toHaveLength(120);
    expect(payload.aps.alert.title.startsWith('a t')).toBe(true);
    expect(payload.aps.alert.body).toHaveLength(500);
    expect(payloadSize(payload)).toBeLessThan(MAX_PAYLOAD_BYTES);
  });
});

describe('sendApns', () => {
  const auth = {
    config: { teamId: TEAM, keyId: KEY_ID, privateKey: '', topic: APNS_TOPIC },
    providerToken: 'provider.jwt.token',
  };
  const payload = apnsPayload({ kind: 'digest', title: 'Today', body: 'Rs 1,200.00 spent', url: '/' });

  it('posts the alert to production with the headers Apple requires', async () => {
    const { fetch, sent } = fakeFetch(
      () => new Response(null, { status: 200, headers: { 'apns-id': 'id-1' } }),
    );
    await expect(
      sendApns(fetch, auth, { token: DEVICE, environment: 'production' }, payload),
    ).resolves.toStrictEqual({
      status: 'sent',
      apnsId: 'id-1',
    });
    expect(sent).toStrictEqual([
      {
        url: `https://api.push.apple.com/3/device/${DEVICE}`,
        method: 'POST',
        headers: {
          authorization: 'bearer provider.jwt.token',
          'apns-topic': 'com.arnoandco.nett',
          'apns-push-type': 'alert',
          'apns-priority': '10',
          'content-type': 'application/json',
        },
        body: payload,
      },
    ]);
  });

  it('posts development tokens to the sandbox', async () => {
    const { fetch, sent } = fakeFetch(() => new Response(null, { status: 200 }));
    await sendApns(fetch, auth, { token: DEVICE, environment: 'development' }, payload);
    expect(sent[0]?.url).toBe(`${APNS_HOSTS.development}/3/device/${DEVICE}`);
  });

  it('never calls Apple for a malformed token or an oversized payload', async () => {
    const { fetch, sent } = fakeFetch(() => new Response(null, { status: 200 }));
    await expect(
      sendApns(fetch, auth, { token: '../../x', environment: 'production' }, payload),
    ).resolves.toStrictEqual({ status: 'drop_token', reason: 'BadDeviceToken' });
    const huge = { ...payload, aps: { ...payload.aps, alert: { title: 't', body: 'b'.repeat(5000) } } };
    await expect(
      sendApns(fetch, auth, { token: DEVICE, environment: 'production' }, huge),
    ).resolves.toStrictEqual({
      status: 'failed',
      reason: 'PayloadTooLarge',
    });
    expect(sent).toHaveLength(0);
  });

  it('treats a network failure as worth a retry, never a throw', async () => {
    await expect(
      sendApns(failingFetch, auth, { token: DEVICE, environment: 'production' }, payload),
    ).resolves.toStrictEqual({
      status: 'retry',
      reason: 'network',
    });
  });
});

describe('apnsResult', () => {
  it('says when the token is dead: 410, BadDeviceToken, DeviceTokenNotForTopic', async () => {
    await expect(answer(410, 'Unregistered')).resolves.toStrictEqual({
      status: 'drop_token',
      reason: 'Unregistered',
    });
    await expect(answer(400, 'BadDeviceToken')).resolves.toStrictEqual({
      status: 'drop_token',
      reason: 'BadDeviceToken',
    });
    await expect(answer(400, 'DeviceTokenNotForTopic')).resolves.toMatchObject({ status: 'drop_token' });
    await expect(answer(410)).resolves.toStrictEqual({ status: 'drop_token', reason: 'HTTP 410' });
  });

  it('retries on 429, 5xx and an expired provider token', async () => {
    await expect(answer(429, 'TooManyRequests')).resolves.toMatchObject({ status: 'retry' });
    await expect(answer(503, 'ServiceUnavailable')).resolves.toMatchObject({ status: 'retry' });
    await expect(answer(403, 'ExpiredProviderToken')).resolves.toMatchObject({ status: 'retry' });
  });

  it('fails without retry on other client errors', async () => {
    await expect(answer(400, 'BadTopic')).resolves.toStrictEqual({ status: 'failed', reason: 'BadTopic' });
    await expect(answer(403, 'InvalidProviderToken')).resolves.toMatchObject({ status: 'failed' });
    const garbled = await apnsResult(new Response('not json', { status: 400 }));
    expect(garbled).toStrictEqual({ status: 'failed', reason: 'HTTP 400' });
  });
});
