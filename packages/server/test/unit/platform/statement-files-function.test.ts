/**
 * The PDF function's adapter (supabase/functions/statement-files/handler.ts, which index.ts serves):
 * it accepts a key derived from every project secret key its environment holds (env-parse.ts
 * gathers them), not a set of its own.
 * Real Requests with no body: an accepted key reaches the content type check (415), a refused one
 * stops at 401. Synthetic keys only.
 */
import { describe, expect, it, vi } from 'vitest';
import { parseFunctionEnv } from '../../../../../supabase/functions/_shared/env-parse.ts';
import { statementFilesFunction } from '../../../../../supabase/functions/statement-files/handler.ts';
import { createStatementFilesHandler } from '../../../src/platform/statement-files-http.ts';
import { statementFilesKey } from '../../../src/platform/statement-files-key.ts';

const FUNCTION_URL = 'http://functions.test/functions/v1/statement-files';

const ENV: Readonly<Record<string, string>> = {
  NETT_DB_URL: 'postgresql://nett_app.sampleref:sample-password@pooler.example.test:6543/postgres',
  SUPABASE_URL: 'https://sampleref.supabase.test',
  SUPABASE_SECRET_KEYS: JSON.stringify({ default: 'sb_secret_default', web: 'sb_secret_web' }),
  SUPABASE_SERVICE_ROLE_KEY: 'legacy-service-role',
};

describe('the statement-files function', () => {
  it('accepts a key derived from every project secret key its environment holds, and no other', async () => {
    const { env } = parseFunctionEnv((name) => ENV[name]);
    // The parts index.ts serves it with.
    const parts = { handler: createStatementFilesHandler, key: statementFilesKey };
    const serve = statementFilesFunction(env, parts, vi.fn<(name: string) => void>());
    const secrets = ['sb_secret_default', 'sb_secret_web', 'legacy-service-role', 'sb_secret_unknown'];
    const statuses = await Promise.all(
      secrets.map(async (secret) => {
        const authorization = `Bearer ${await statementFilesKey(secret)}`;
        const response = await serve(
          new Request(FUNCTION_URL, { method: 'POST', headers: { authorization } }),
        );
        return response.status;
      }),
    );
    expect(statuses).toStrictEqual([415, 415, 415, 401]);
  });
});
