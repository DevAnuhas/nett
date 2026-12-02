/** The runtime role (D-021) can only reach data by becoming `authenticated` with claims. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb } from '../../src/db.ts';
import type { Sql } from '../../src/db.ts';
import { TEST_DATABASE_URL, testSql } from './helpers.ts';

describe('nett_app runtime role', () => {
  let app: Sql;

  beforeAll(async () => {
    const password = crypto.randomUUID();
    await testSql().unsafe(`alter role nett_app with login password '${password}'`);
    const url = new URL(TEST_DATABASE_URL);
    url.username = 'nett_app';
    url.password = password;
    app = createDb(url.toString(), { max: 1 });
  });

  afterAll(async () => {
    await app.end({ timeout: 5 });
  });

  it('has no table access without set role', async () => {
    await expect(app`select count(*) from nett.accounts`).rejects.toMatchObject({ code: '42501' });
  });

  it('can resolve tokens through the security-definer functions', async () => {
    const rows = await app`select * from nett.resolve_agent_token(${'0'.repeat(64)})`;
    expect(rows).toHaveLength(0);
  });

  it('cannot become postgres or service_role', async () => {
    await expect(app.unsafe('set role postgres')).rejects.toMatchObject({ code: '42501' });
    await expect(app.unsafe('set role service_role')).rejects.toMatchObject({ code: '42501' });
  });

  it('reads through RLS once it becomes authenticated', async () => {
    const rows = await app.begin(async (tx) => {
      await tx.unsafe('set local role authenticated');
      await tx`select set_config('request.jwt.claim.sub', ${crypto.randomUUID()}, true)`;
      return tx<{ n: number }[]>`select count(*)::int as n from nett.accounts`;
    });
    expect(rows[0]?.n).toBe(0);
  });
});
