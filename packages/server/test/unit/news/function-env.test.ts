/**
 * News's variables in the Edge Functions' environment (supabase/functions/_shared/env-parse.ts,
 * docs/email.md): all optional for the functions that don't use them; an invalid one reads as unset
 * (or as the default) with one warning that names the variable, never its value. Synthetic values.
 */
import { describe, expect, it } from 'vitest';
import { parseFunctionEnv } from '../../../../../supabase/functions/_shared/env-parse.ts';

const REQUIRED: Readonly<Record<string, string>> = {
  NETT_DB_URL: 'postgresql://nett_app.sampleref:sample-password@pooler.example.test:6543/postgres',
  SUPABASE_URL: 'https://sampleref.supabase.test',
};

const KEY = 're_sample0123456789abcdef';
const WEBHOOK = 'whsec_c2FtcGxlLXdlYmhvb2stc2VjcmV0LTAxMjM0NTY3';
const TOKEN_SECRET = 'sample-news-token-secret-0123456789abcdef';

function parse(vars: Readonly<Record<string, string>>): ReturnType<typeof parseFunctionEnv> {
  return parseFunctionEnv((name) => ({ ...REQUIRED, ...vars })[name]);
}

function news(env: ReturnType<typeof parseFunctionEnv>['env']): unknown[] {
  return [
    env.RESEND_NEWS_API_KEY,
    env.RESEND_WEBHOOK_SECRET,
    env.NEWS_TOKEN_SECRET,
    env.NEWS_DAILY_CAP,
    env.NEWS_SITE_URL,
  ];
}

describe('news in the Edge Functions environment', () => {
  it('reads nothing, the default cap and the website’s origin when none is set, and warns about nothing', () => {
    const { env, warnings } = parse({});
    expect(news(env)).toStrictEqual([null, null, null, 40, 'https://nettsavings.com']);
    expect(warnings).toStrictEqual([]);
  });

  it('reads valid values, trimmed', () => {
    const { env, warnings } = parse({
      RESEND_NEWS_API_KEY: ` ${KEY} `,
      RESEND_WEBHOOK_SECRET: WEBHOOK,
      NEWS_TOKEN_SECRET: TOKEN_SECRET,
      NEWS_DAILY_CAP: '100',
      NEWS_SITE_URL: 'http://localhost:3001',
    });
    expect(news(env)).toStrictEqual([KEY, WEBHOOK, TOKEN_SECRET, 100, 'http://localhost:3001']);
    expect(warnings).toStrictEqual([]);
  });

  it('reads an invalid value as unset or the default, with a warning that never holds the value', () => {
    const { env, warnings } = parse({
      RESEND_NEWS_API_KEY: 'sk_not_a_resend_key',
      RESEND_WEBHOOK_SECRET: 'not-a-whsec',
      NEWS_TOKEN_SECRET: 'short',
      NEWS_DAILY_CAP: 'forty',
    });
    expect(news(env)).toStrictEqual([null, null, null, 40, 'https://nettsavings.com']);
    expect(warnings).toStrictEqual([
      'RESEND_NEWS_API_KEY is set but is not valid; read as unset',
      'RESEND_WEBHOOK_SECRET is set but is not valid; read as unset',
      'NEWS_TOKEN_SECRET is set but is not valid; read as unset',
      'NEWS_DAILY_CAP is not a whole number from 0; the default 40 applies',
    ]);
    expect(warnings.join(' ')).not.toMatch(/sk_not|whsec|short|forty/u);
  });

  it('refuses a website address that is not one, at cold start', () => {
    expect(() => parse({ NEWS_SITE_URL: 'nettsavings.com' })).toThrow(/NEWS_SITE_URL/u);
  });
});
