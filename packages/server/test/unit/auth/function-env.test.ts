/**
 * Sign in with Apple's secrets in the Edge Functions' environment (supabase/functions/_shared/
 * env-parse.ts, docs/sign-in-providers.md §5): the Sign in with Apple key and the seal's private
 * keys. Both optional (only the `jobs` function uses them today); an invalid one reads as unset with
 * one warning that names the variable, never its value. Every key here is made for the test.
 */
import { describe, expect, it } from 'vitest';
import { parseFunctionEnv } from '../../../../../supabase/functions/_shared/env-parse.ts';

const REQUIRED: Readonly<Record<string, string>> = {
  NETT_DB_URL: 'postgresql://nett_app.sampleref:sample-password@pooler.example.test:6543/postgres',
  SUPABASE_URL: 'https://sampleref.supabase.test',
};

const PEM =
  '-----BEGIN PRIVATE KEY-----\nMIGTAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBHkwdwIBAQQgSAMPLE\n-----END PRIVATE KEY-----\n';

function parse(vars: Readonly<Record<string, string>>) {
  return parseFunctionEnv((name) => ({ ...REQUIRED, ...vars })[name]);
}

function signInKey(over: Record<string, unknown> = {}): string {
  return JSON.stringify({ keyId: 'ABC123DEFG', teamId: 'TEAM123456', privateKey: PEM, ...over });
}

async function sealKeys(): Promise<Record<string, JsonWebKey>> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  return { '20261210-0a1b2c3d': { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, d: jwk.d } };
}

/** An object's own keys and its prototype; a failure when nothing was read. */
function shapeOf(value: object | null): { own: string[]; proto: unknown } {
  if (value === null) throw new Error('nothing was read');
  const proto: unknown = Object.getPrototypeOf(value);
  return { own: Object.keys(value), proto };
}

describe('the Edge Functions’ Sign in with Apple secrets', () => {
  it('reads nothing and warns about nothing when neither is set', () => {
    const { env, warnings } = parse({});
    expect([env.APPLE_SIGN_IN_KEY, env.APPLE_TOKEN_SEAL_PRIVATE, warnings]).toStrictEqual([null, null, []]);
  });

  it('reads the Sign in with Apple key as its key id, team id and .p8', () => {
    const { env, warnings } = parse({ APPLE_SIGN_IN_KEY: ` ${signInKey()} ` });
    expect({ key: env.APPLE_SIGN_IN_KEY, warnings }).toStrictEqual({
      key: { keyId: 'ABC123DEFG', teamId: 'TEAM123456', privateKeyPem: PEM },
      warnings: [],
    });
  });

  it('reads the seal keys as a map of key id to P-256 private JWK', async () => {
    const keys = await sealKeys();
    const { env, warnings } = parse({ APPLE_TOKEN_SEAL_PRIVATE: JSON.stringify(keys) });
    expect({ keys: env.APPLE_TOKEN_SEAL_PRIVATE, warnings }).toStrictEqual({ keys, warnings: [] });
  });

  it('reads an invalid Sign in with Apple key as unset, with one warning that names it and nothing else', () => {
    const bad = [
      'not json',
      '[]',
      signInKey({ keyId: 'abc' }),
      signInKey({ teamId: 'team 12345' }),
      signInKey({ privateKey: 'not a pem' }),
      JSON.stringify({ keyId: 'ABC123DEFG', teamId: 'TEAM123456' }),
    ];
    const read = bad.map((value) => parse({ APPLE_SIGN_IN_KEY: value }));
    expect(read.map((r) => r.env.APPLE_SIGN_IN_KEY)).toStrictEqual(bad.map(() => null));
    expect(read.map((r) => r.warnings)).toStrictEqual(
      bad.map(() => ['APPLE_SIGN_IN_KEY is set but is not valid; read as unset']),
    );
  });

  it('reads invalid seal keys as unset, with one warning, never quoting a key', async () => {
    const keys = await sealKeys();
    const [kid] = Object.keys(keys);
    const publicOnly = { [String(kid)]: { ...keys[String(kid)], d: undefined } };
    const bad = [
      'not json',
      '[]',
      '{}',
      JSON.stringify(publicOnly),
      JSON.stringify({ 'a.b': keys[String(kid)] }),
    ];
    const read = bad.map((value) => parse({ APPLE_TOKEN_SEAL_PRIVATE: value }));
    expect(read.map((r) => r.env.APPLE_TOKEN_SEAL_PRIVATE)).toStrictEqual(bad.map(() => null));
    const said = read.flatMap((r) => r.warnings);
    expect(said).toStrictEqual(
      bad.map(() => 'APPLE_TOKEN_SEAL_PRIVATE is set but is not valid; read as unset'),
    );
  });

  it('keeps a key id named like a prototype field as a key id', async () => {
    const [jwk] = Object.values(await sealKeys());
    const { env } = parse({ APPLE_TOKEN_SEAL_PRIVATE: `{"__proto__": ${JSON.stringify(jwk)}}` });
    expect(shapeOf(env.APPLE_TOKEN_SEAL_PRIVATE)).toStrictEqual({
      own: ['__proto__'],
      proto: Object.prototype,
    });
  });

  it('keeps one variable’s mistake from turning off the other', async () => {
    const keys = await sealKeys();
    const { env } = parse({ APPLE_SIGN_IN_KEY: 'not json', APPLE_TOKEN_SEAL_PRIVATE: JSON.stringify(keys) });
    expect([env.APPLE_SIGN_IN_KEY, env.APPLE_TOKEN_SEAL_PRIVATE]).toStrictEqual([null, keys]);
  });
});
