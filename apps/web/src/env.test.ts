import { afterEach, describe, expect, it, vi } from 'vitest';
import { databaseUrlProblem, demoConfigured, parseServerEnv, uiFixturesEnabled } from './env.ts';

describe('uiFixturesEnabled', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('is off unless asked for', () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('NETT_UI_FIXTURES', '');
    expect(uiFixturesEnabled()).toBe(false);
  });

  it('turns on in development', () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('NETT_UI_FIXTURES', '1');
    expect(uiFixturesEnabled()).toBe(true);
  });

  it('can never be enabled in production (it bypasses auth)', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('NETT_UI_FIXTURES', '1');
    expect(uiFixturesEnabled()).toBe(false);
  });
});

describe('demoConfigured', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('needs only the demo email: sign-in is minted server side, there is no password', () => {
    vi.stubEnv('DEMO_USER_EMAIL', '');
    expect(demoConfigured()).toBe(false);
    vi.stubEnv('DEMO_USER_EMAIL', 'demo@example.com');
    expect(demoConfigured()).toBe(true);
  });
});

describe('databaseUrlProblem', () => {
  it('accepts the runtime role, directly or through the pooler', () => {
    expect(
      [
        'postgresql://nett_app:synthetic@db.abcdefghijklmnop.supabase.co:5432/postgres',
        'postgres://nett_app.abcdefghijklmnop:synthetic@aws-0-ap-south-1.pooler.supabase.com:6543/postgres',
      ].map((url) => databaseUrlProblem(url)),
    ).toStrictEqual([null, null]);
  });

  it('accepts any role on a local stack', () => {
    expect(
      [
        'postgresql://postgres:postgres@127.0.0.1:54322/postgres',
        'postgresql://postgres:postgres@localhost:54322/postgres',
        'postgresql://postgres:postgres@[::1]:54322/postgres',
      ].map((url) => databaseUrlProblem(url)),
    ).toStrictEqual([null, null, null]);
  });

  it('refuses a superuser, a look-alike role, other schemes and garbage outside localhost', () => {
    const refused = [
      'postgresql://postgres:synthetic@db.abcdefghijklmnop.supabase.co:5432/postgres',
      'postgres://postgres.abcdefghijklmnop:synthetic@aws-0-ap-south-1.pooler.supabase.com:6543/postgres',
      'postgresql://nett_app_admin:synthetic@db.example.test:5432/postgres',
      'postgresql://nett_app.x.y:synthetic@db.example.test:5432/postgres',
      'postgresql://service_role@db.example.test/postgres',
      'postgresql://db.example.test/postgres',
      'mysql://nett_app:synthetic@db.example.test/postgres',
      'postgresql://postgres:synthetic@localhost.evil.example/postgres',
      'postgresql://postgres:synthetic@127.0.0.1.evil.example/postgres',
      'not a url',
    ];
    expect(refused.map((url) => databaseUrlProblem(url) === null)).toStrictEqual(refused.map(() => false));
  });

  it('makes the server environment refuse a non-runtime role', () => {
    const env = {
      NEXT_PUBLIC_SUPABASE_URL: 'https://project.example.test',
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_synthetic',
      SUPABASE_SECRET_KEY: 'sb_secret_synthetic',
    };
    expect(() =>
      parseServerEnv({
        ...env,
        DATABASE_URL: 'postgresql://postgres:synthetic@db.example.test:5432/postgres',
      }),
    ).toThrow(/nett_app/u);
    expect(
      parseServerEnv({
        ...env,
        DATABASE_URL: 'postgresql://nett_app:synthetic@db.example.test:5432/postgres',
      }).DATABASE_URL,
    ).toBe('postgresql://nett_app:synthetic@db.example.test:5432/postgres');
  });
});

describe('the server environment’s secret key', () => {
  it('is trimmed, as the functions trim theirs, so a pasted newline can’t change the PDF function’s key', () => {
    const env = parseServerEnv({
      NEXT_PUBLIC_SUPABASE_URL: 'https://project.example.test',
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_synthetic',
      SUPABASE_SECRET_KEY: ' sb_secret_synthetic\n',
      DATABASE_URL: 'postgresql://nett_app:synthetic@db.example.test:5432/postgres',
    });
    expect(env.SUPABASE_SECRET_KEY).toBe('sb_secret_synthetic');
  });
});
