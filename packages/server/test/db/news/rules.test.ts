/**
 * The database's copies of @nett/core news.ts rules, held to the originals case by case:
 * nett.news_change_applies (consentChangeApplies) and nett.news_email_hash (the server's hash of a
 * normalized address). The functions are internal (no role but their owner runs them), so the test
 * asks as supabase_admin.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CONSENT_STATES, consentChangeApplies, normalizeEmail } from '@nett/core/news.ts';
import type { ConsentState } from '@nett/core/news.ts';
import type { Sql } from '../../../src/db.ts';
import { sha256Hex } from '../../../src/platform/tokens.ts';
import { supabaseAdminSql } from '../helpers.ts';

const T0 = new Date('2026-12-10T07:00:00.000Z');
const T1 = new Date('2026-12-10T08:00:00.000Z');

type Current = { state: ConsentState; at: Date } | null;

/** The database's row for a current state: one that never subscribed is `withdrawn` at -infinity. */
function asRow(current: Current): { state: ConsentState; at: string } {
  return current === null
    ? { state: 'withdrawn', at: '-infinity' }
    : { state: current.state, at: current.at.toISOString() };
}

async function databaseApplies(
  admin: Sql,
  current: Current,
  change: { state: ConsentState; at: Date },
): Promise<boolean | undefined> {
  const row = asRow(current);
  const [answer] = await admin<{ applies: boolean }[]>`
    select nett.news_change_applies(${row.state}, ${row.at}::timestamptz, ${change.state}, ${change.at}) as applies`;
  return answer?.applies;
}

async function databaseHash(admin: Sql, email: string): Promise<string | undefined> {
  const [row] = await admin<{ hash: string }[]>`select nett.news_email_hash(${email}) as hash`;
  return row?.hash;
}

describe('news rules in the database', () => {
  let admin: Sql;

  beforeAll(() => {
    admin = supabaseAdminSql();
  });

  afterAll(async () => {
    await admin.end({ timeout: 5 });
  });

  it('decides which consent wins exactly as @nett/core does', async () => {
    const currents: Current[] = [
      null,
      ...CONSENT_STATES.flatMap((state) => [T0, T1].map((at) => ({ state, at }))),
    ];
    const cases = currents.flatMap((current) =>
      CONSENT_STATES.flatMap((state) => [T0, T1].map((at) => ({ current, change: { state, at } }))),
    );
    const database = await Promise.all(
      cases.map(async ({ current, change }) => databaseApplies(admin, current, change)),
    );
    expect(database).toStrictEqual(cases.map(({ current, change }) => consentChangeApplies(current, change)));
  });

  it('hashes an address as the server does', async () => {
    const inputs = ['Reader@Nett.Test', 'first.last+news@mail.nett.test', "o'brien@nett.test"];
    const normalized = inputs.map((email) => String(normalizeEmail(email)));
    const database = await Promise.all(inputs.map(async (email) => databaseHash(admin, email)));
    expect(database).toStrictEqual(await Promise.all(normalized.map(async (email) => sha256Hex(email))));
  });
});
