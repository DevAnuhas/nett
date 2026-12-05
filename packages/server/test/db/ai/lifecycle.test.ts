/**
 * Start over and Delete account with AI rows (docs/ai.md §13.11): Start over wipes every AI owner
 * table and keeps the person's AI switch and consent (settings); deleting the account cascades
 * every AI row, and the admin row with it. Nett's spend and stats belong to no owner and stay.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AI_DISCLOSURE_VERSION } from '@nett/core/ai-disclosure.ts';
import { updateProfile } from '../../../src/access.ts';
import type { Sql } from '../../../src/db.ts';
import { resetWorkspace, WORKSPACE_TABLES } from '../../../src/workspace.ts';
import {
  asUser,
  createTestUser,
  deleteAsAuth,
  deleteTestUsers,
  supabaseAdminSql,
  testSql,
} from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { seedEverything } from '../rls/fixture.ts';
import { rowCounts } from '../rls/probes.ts';

const AI_OWNER_TABLES = [
  'ai_calls',
  'ai_decisions',
  'ai_jobs',
  'ai_proposals',
  'memory_facts',
  'memory_fact_people',
] as const;

const NOW = new Date('2026-12-05T10:00:00+05:30');

function zeros(): Record<string, number> {
  return Object.fromEntries(AI_OWNER_TABLES.map((t) => [t, 0]));
}

/** An owner with a row in every table, AI ones included, the switch off and consent given. */
async function busyOwner(label: string, users: TestUser[]): Promise<TestUser> {
  const user = await createTestUser(label);
  users.push(user);
  await asUser(user, async (ctx) => seedEverything(ctx));
  await asUser(user, async (ctx) =>
    updateProfile(ctx, { aiEnabled: false, aiConsent: { version: AI_DISCLOSURE_VERSION } }),
  );
  return user;
}

async function aiSettings(user: TestUser) {
  const [row] = await testSql()<{ ai_enabled: boolean; ai_consent_version: string | null }[]>`
    select ai_enabled, ai_consent_version from nett.profiles where owner_id = ${user.userId}`;
  return row;
}

describe('the AI rows, through Start over and Delete account', () => {
  const users: TestUser[] = [];
  let admin: Sql;

  beforeAll(() => {
    admin = supabaseAdminSql();
  });

  afterAll(async () => {
    await admin.end({ timeout: 5 });
    await deleteTestUsers(...users);
  });

  it('lists every AI owner table as wiped by Start over', () => {
    expect(AI_OWNER_TABLES.map((t) => WORKSPACE_TABLES[t]?.reset)).toStrictEqual(
      AI_OWNER_TABLES.map(() => 'wiped'),
    );
  });

  it("wipes the owner's AI rows, keeps their switch and consent, and leaves another owner's alone", async () => {
    const owner = await busyOwner('ai-reset', users);
    const bystander = await busyOwner('ai-reset-bystander', users);
    const bystanderBefore = await rowCounts(bystander, AI_OWNER_TABLES);
    const result = await asUser(owner, async (ctx) => resetWorkspace(ctx, { trackFrom: '2026-11-01' }), {
      now: NOW,
    });
    const deleted = new Set(
      Object.entries(result.deleted)
        .filter(([, n]) => n > 0)
        .map(([t]) => t),
    );
    expect({
      notDeleted: AI_OWNER_TABLES.filter((t) => !deleted.has(t)),
      after: await rowCounts(owner, AI_OWNER_TABLES),
      settings: await aiSettings(owner),
      bystander: await rowCounts(bystander, AI_OWNER_TABLES),
    }).toStrictEqual({
      notDeleted: [],
      after: zeros(),
      settings: { ai_enabled: false, ai_consent_version: AI_DISCLOSURE_VERSION },
      bystander: bystanderBefore,
    });
  });

  it('cascades every AI row and the admin row when the account is deleted', async () => {
    const owner = await busyOwner('ai-delete', users);
    await testSql()`insert into nett.admins (user_id) values (${owner.userId})`;
    await deleteAsAuth(admin, owner.userId);
    const [admins] = await testSql()<{ n: number }[]>`
      select count(*)::int as n from nett.admins where user_id = ${owner.userId}`;
    expect({ rows: await rowCounts(owner, AI_OWNER_TABLES), admins: admins?.n }).toStrictEqual({
      rows: zeros(),
      admins: 0,
    });
  });

  it("keeps Nett's spend and the AI log out of any account's reach: neither references a user", async () => {
    // Their rows are counted by ai/gate.test.ts, which changes them; here only their shape is read.
    const rows = await testSql()<{ table_name: string }[]>`
      select distinct c.conrelid::regclass::text as table_name
      from pg_constraint c
      where c.contype = 'f' and c.confrelid = 'auth.users'::regclass
        and c.conrelid in ('nett.ai_spend_daily'::regclass, 'nett.ai_daily_stats'::regclass)`;
    expect(rows.map((r) => r.table_name)).toStrictEqual([]);
  });
});
