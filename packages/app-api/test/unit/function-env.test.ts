/**
 * The Edge Functions' environment (supabase/functions/_shared/env-parse.ts, read by env.ts at cold
 * start): a missing or invalid required variable fails the function loudly, but an optional one
 * that only one feature uses never takes the others down. An invalid DEMO_USER_EMAIL reads as
 * unset (the demo route then answers its 409), with one warning that never repeats the value.
 */
import { describe, expect, it } from 'vitest';
import {
  DEMO_EMAIL_INVALID_WARNING,
  parseFunctionEnv,
} from '../../../../supabase/functions/_shared/env-parse.ts';

const DB_URL = 'postgresql://nett_app.sampleref:sample-password@pooler.example.test:6543/postgres';
const PROJECT_URL = 'https://sampleref.supabase.test';

const REQUIRED: Readonly<Record<string, string>> = {
  NETT_DB_URL: DB_URL,
  SUPABASE_URL: PROJECT_URL,
  SUPABASE_SECRET_KEY: 'sample-secret-key',
  NETT_APP_URL: 'https://app.example.test',
};

function reading(vars: Readonly<Record<string, string>>): (name: string) => string | undefined {
  return (name) => vars[name];
}

/** A value as JSON in base64url, as a JWT carries its parts. */
function base64url(value: unknown): string {
  return btoa(JSON.stringify(value)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

/** A JWT-shaped key with these claims and a dummy signature: synthetic, never a project's. */
function syntheticJwt(claims: Readonly<Record<string, string>>): string {
  return `${base64url({ alg: 'HS256', typ: 'JWT' })}.${base64url(claims)}.sample-signature`;
}

describe('the Edge Functions environment', () => {
  it('uses the injected default project key for the metadata check and keeps storage separate', () => {
    const { env } = parseFunctionEnv(
      reading({
        ...REQUIRED,
        SUPABASE_SECRET_KEYS: JSON.stringify({ default: 'synthetic-project-key', other: 'other-key' }),
      }),
    );
    expect([env.modelCheckKey, env.storageKey]).toStrictEqual(['synthetic-project-key', 'sample-secret-key']);
  });

  it('holds every project secret key a caller may derive the PDF function’s key from, and nothing else', () => {
    // Supabase refuses function secrets named SUPABASE_*: a function holds the injected secret keys
    // (every entry of SUPABASE_SECRET_KEYS) and the legacy service-role key, never a publishable,
    // anon or blank one.
    const { env } = parseFunctionEnv(
      reading({
        NETT_DB_URL: DB_URL,
        SUPABASE_URL: PROJECT_URL,
        SUPABASE_SECRET_KEYS: JSON.stringify({
          default: ' sb_secret_default ',
          web: 'sb_secret_web',
          blank: '  ',
          number: 7,
        }),
        SUPABASE_SERVICE_ROLE_KEY: 'legacy-service-role\n',
        SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: 'sb_publishable_default' }),
        SUPABASE_ANON_KEY: 'legacy-anon',
      }),
    );
    expect(env.projectSecretKeys.toSorted()).toStrictEqual(
      ['legacy-service-role', 'sb_secret_default', 'sb_secret_web'].toSorted(),
    );
  });

  it('holds SUPABASE_SECRET_KEY too, should the runtime have one by that name', () => {
    const { env } = parseFunctionEnv(
      reading({
        NETT_DB_URL: DB_URL,
        SUPABASE_URL: PROJECT_URL,
        SUPABASE_SECRET_KEYS: JSON.stringify({ default: 'sb_secret_default' }),
        SUPABASE_SERVICE_ROLE_KEY: 'legacy-service-role',
        SUPABASE_SECRET_KEY: 'sb_secret_named',
      }),
    );
    expect(env.projectSecretKeys.toSorted()).toStrictEqual(
      ['legacy-service-role', 'sb_secret_default', 'sb_secret_named'].toSorted(),
    );
  });

  it('drops a key that looks public, whatever variable it came in', () => {
    // A publishable key, or a JWT whose role is anon, is one anyone may hold: a key derived from it
    // must never open the PDF function, even when the project's settings put it in the wrong place.
    const serviceRole = syntheticJwt({ role: 'service_role', iss: 'supabase' });
    const { env } = parseFunctionEnv(
      reading({
        NETT_DB_URL: DB_URL,
        SUPABASE_URL: PROJECT_URL,
        SUPABASE_SECRET_KEYS: JSON.stringify({ default: 'sb_publishable_sample', other: 'sb_secret_other' }),
        SUPABASE_SERVICE_ROLE_KEY: syntheticJwt({ role: 'anon', iss: 'supabase' }),
        SUPABASE_SECRET_KEY: serviceRole,
      }),
    );
    expect(env.projectSecretKeys.toSorted()).toStrictEqual([serviceRole, 'sb_secret_other'].toSorted());
  });

  it('holds each key once, and none when the project gives none', () => {
    const same = parseFunctionEnv(
      reading({ ...REQUIRED, SUPABASE_SECRET_KEYS: JSON.stringify({ default: 'sample-secret-key' }) }),
    );
    const none = parseFunctionEnv(
      reading({
        NETT_DB_URL: DB_URL,
        SUPABASE_URL: PROJECT_URL,
        SUPABASE_SECRET_KEYS: 'not json',
      }),
    );
    expect([same.env.projectSecretKeys, none.env.projectSecretKeys]).toStrictEqual([
      ['sample-secret-key'],
      [],
    ]);
  });

  it('reads a valid demo email', () => {
    const parsed = parseFunctionEnv(reading({ ...REQUIRED, DEMO_USER_EMAIL: 'demo@example.test' }));
    expect(parsed.env.DEMO_USER_EMAIL).toBe('demo@example.test');
    expect(parsed.warnings).toStrictEqual([]);
  });

  it('reads an unset or blank demo email as unset, with no warning', () => {
    for (const vars of [REQUIRED, { ...REQUIRED, DEMO_USER_EMAIL: '   ' }]) {
      const parsed = parseFunctionEnv(reading(vars));
      expect(parsed.env.DEMO_USER_EMAIL).toBeNull();
      expect(parsed.warnings).toStrictEqual([]);
    }
  });

  it('reads an invalid demo email as unset, warns once without the value, and changes nothing else', () => {
    const invalid = 'not an address';
    const parsed = parseFunctionEnv(reading({ ...REQUIRED, DEMO_USER_EMAIL: invalid }));
    expect(parsed.env).toStrictEqual(parseFunctionEnv(reading(REQUIRED)).env);
    expect(parsed.warnings).toStrictEqual([DEMO_EMAIL_INVALID_WARNING]);
    expect(DEMO_EMAIL_INVALID_WARNING).toBe('DEMO_USER_EMAIL is not a valid address; the demo is off');
    expect(parsed.warnings.join(' ')).not.toContain(invalid);
  });

  it('still fails loudly on a missing required variable or an invalid optional URL', () => {
    const { NETT_DB_URL: _omitted, ...withoutDb } = REQUIRED;
    expect(() => parseFunctionEnv(reading(withoutDb))).toThrow('NETT_DB_URL');
    expect(() => parseFunctionEnv(reading({ ...REQUIRED, NETT_APP_URL: 'not a url' }))).toThrow(
      'NETT_APP_URL',
    );
  });

  it('refuses a database URL that is not the runtime role', () => {
    const postgres = 'postgresql://postgres:sample-password@pooler.example.test:6543/postgres';
    expect(() => parseFunctionEnv(reading({ ...REQUIRED, NETT_DB_URL: postgres }))).toThrow('NETT_DB_URL');
  });
});
