/**
 * Billing's and the hourly jobs' variables in the Edge Functions' environment
 * (supabase/functions/_shared/env-parse.ts, docs/billing.md §8, D-180). All optional for the
 * functions that don't use them; an invalid one reads as unset with one warning that names the
 * variable, never its value. Enforcement is on only for exactly `on`. Synthetic values only.
 */
import { describe, expect, it } from 'vitest';
import { parseFunctionEnv } from '../../../../../supabase/functions/_shared/env-parse.ts';

const REQUIRED: Readonly<Record<string, string>> = {
  NETT_DB_URL: 'postgresql://nett_app.sampleref:sample-password@pooler.example.test:6543/postgres',
  SUPABASE_URL: 'https://sampleref.supabase.test',
};

const WEBHOOK_AUTH = 'Bearer sample-webhook-auth-0123456789abcdef';
const SECRET_KEY = 'sk_sample0123456789abcdef';
const JOBS_SECRET = 'sample-jobs-secret-0123456789abcdef0123';

function parse(vars: Readonly<Record<string, string>>) {
  return parseFunctionEnv((name) => ({ ...REQUIRED, ...vars })[name]);
}

describe('billing in the Edge Functions environment', () => {
  it('reads nothing and warns about nothing when none is set', () => {
    const { env, warnings } = parse({});
    expect([
      env.REVENUECAT_WEBHOOK_AUTH,
      env.REVENUECAT_SECRET_KEY,
      env.REVENUECAT_PROJECT_ID,
      env.NETT_BILLING_ENFORCE,
      env.JOBS_SECRET,
    ]).toStrictEqual([null, null, null, false, null]);
    expect(warnings).toStrictEqual([]);
  });

  it('reads valid values, trimmed', () => {
    const { env, warnings } = parse({
      REVENUECAT_WEBHOOK_AUTH: ` ${WEBHOOK_AUTH} `,
      REVENUECAT_SECRET_KEY: SECRET_KEY,
      REVENUECAT_PROJECT_ID: 'proj1a2b3c4d',
      NETT_BILLING_ENFORCE: 'on',
      JOBS_SECRET,
    });
    expect([
      env.REVENUECAT_WEBHOOK_AUTH,
      env.REVENUECAT_SECRET_KEY,
      env.REVENUECAT_PROJECT_ID,
      env.NETT_BILLING_ENFORCE,
      env.JOBS_SECRET,
    ]).toStrictEqual([WEBHOOK_AUTH, SECRET_KEY, 'proj1a2b3c4d', true, JOBS_SECRET]);
    expect(warnings).toStrictEqual([]);
  });

  it.each([
    ['REVENUECAT_WEBHOOK_AUTH', 'too-short'],
    ['REVENUECAT_SECRET_KEY', 'pk_public_key_is_not_secret'],
    ['REVENUECAT_SECRET_KEY', 'sk_'],
    ['REVENUECAT_PROJECT_ID', '../projects'],
    ['JOBS_SECRET', 'short'],
  ])('reads an invalid %s as unset, warning once without the value', (name, value) => {
    const { env, warnings } = parse({ [name]: value });
    expect(Reflect.get(env, name)).toBeNull();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain(name);
    expect(warnings[0]).not.toContain(value);
  });

  it.each(['true', 'ON', '1', 'yes', 'off'])('keeps enforcement off for %j, with a warning', (value) => {
    const { env, warnings } = parse({ NETT_BILLING_ENFORCE: value });
    expect(env.NETT_BILLING_ENFORCE).toBe(false);
    expect(warnings).toStrictEqual(['NETT_BILLING_ENFORCE is not `on`; the subscription is not enforced']);
  });

  it('reads `on` with spaces around it as on', () => {
    expect(parse({ NETT_BILLING_ENFORCE: ' on ' }).env.NETT_BILLING_ENFORCE).toBe(true);
  });

  it('never takes the required variables down: an invalid billing value still parses the rest', () => {
    const { env } = parse({ REVENUECAT_SECRET_KEY: 'nope', NETT_BILLING_ENFORCE: 'maybe' });
    expect(env.NETT_DB_URL).toBe(REQUIRED.NETT_DB_URL);
  });
});
