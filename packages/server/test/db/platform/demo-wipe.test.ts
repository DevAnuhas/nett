/**
 * nett.wipe_demo_owner: wipes every `nett` row of a demo owner (statement-backed rows included),
 * re-bootstraps the workspace, keeps the id and is_demo, refuses anyone else and touches nobody else.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { seedEverything } from '../rls/fixture.ts';
import { catalog, rowCounts } from '../rls/probes.ts';
import { codeOf } from './outcomes.ts';

async function wipe(user: TestUser): Promise<string> {
  try {
    await testSql()`select nett.wipe_demo_owner(${user.userId})`;
    return 'ok';
  } catch (error) {
    return codeOf(error);
  }
}

/** Tables with rows for this owner, beyond what a fresh workspace has. */
async function nonEmpty(user: TestUser): Promise<string[]> {
  const counts = await rowCounts(user, await catalog('BASE TABLE'));
  return Object.entries(counts)
    .filter(([, n]) => n > 0)
    .map(([t]) => t)
    .toSorted();
}

describe('demo wipe', () => {
  let demo: TestUser;
  let bystander: TestUser;

  beforeAll(async () => {
    demo = await createTestUser('demo-wipe');
    bystander = await createTestUser('demo-bystander');
    // Seed existing access rows before marking this workspace as demo. A demo cannot register a new APNs token.
    await asUser(demo, async (ctx) => seedEverything(ctx));
    await testSql()`update nett.profiles set is_demo = true, digest_hour = 7 where owner_id = ${demo.userId}`;
    await asUser(bystander, async (ctx) => seedEverything(ctx));
  });

  afterAll(async () => {
    await deleteTestUsers(demo, bystander);
  });

  it('refuses a workspace that is not a demo', async () => {
    const before = await rowCounts(bystander, await catalog('BASE TABLE'));
    await expect(wipe(bystander)).resolves.toBe('42501');
    await expect(rowCounts(bystander, await catalog('BASE TABLE'))).resolves.toStrictEqual(before);
  });

  it('leaves a demo workspace exactly like a new one, keeping its id and demo flag', async () => {
    const fresh = await createTestUser('demo-fresh');
    try {
      const bystanderBefore = await rowCounts(bystander, await catalog('BASE TABLE'));
      await expect(wipe(demo)).resolves.toBe('ok');
      const freshCounts = await rowCounts(fresh, await catalog('BASE TABLE'));
      await expect(rowCounts(demo, await catalog('BASE TABLE'))).resolves.toStrictEqual(freshCounts);
      await expect(nonEmpty(demo)).resolves.toStrictEqual(['accounts', 'plan_settings', 'profiles']);
      const [profile] = await testSql()<{ is_demo: boolean; digest_hour: number }[]>`
        select is_demo, digest_hour from nett.profiles where owner_id = ${demo.userId}`;
      expect({ ...profile }).toStrictEqual({ is_demo: true, digest_hour: 20 });
      await expect(rowCounts(bystander, await catalog('BASE TABLE'))).resolves.toStrictEqual(bystanderBefore);
    } finally {
      await deleteTestUsers(fresh);
    }
  });

  it('may be called by the runtime role only', async () => {
    const [row] = await testSql()<{ app: boolean; authed: boolean; anon: boolean }[]>`
      select has_function_privilege('nett_app', 'nett.wipe_demo_owner(uuid)', 'execute') as app,
             has_function_privilege('authenticated', 'nett.wipe_demo_owner(uuid)', 'execute') as authed,
             has_function_privilege('anon', 'nett.wipe_demo_owner(uuid)', 'execute') as anon`;
    expect({ ...row }).toStrictEqual({ app: true, authed: false, anon: false });
  });
});
