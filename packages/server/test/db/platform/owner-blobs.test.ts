/** Inside withUser, ctx.blobs is limited to the actor's own storage prefix. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asUser, createTestUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { outcomes } from './outcomes.ts';

describe('ctx.blobs', () => {
  let alice: TestUser;
  let bob: TestUser;

  beforeAll(async () => {
    [alice, bob] = await Promise.all([createTestUser('blobs-alice'), createTestUser('blobs-bob')]);
  });

  afterAll(async () => {
    await deleteTestUsers(alice, bob);
  });

  it("stores under the actor's prefix and refuses another owner's", async () => {
    const own = `${alice.userId}/statements/2026/synthetic.csv`;
    const foreign = `${bob.userId}/statements/2026/synthetic.csv`;
    const bytes = new TextEncoder().encode('date,amount\n');
    const results = await outcomes([
      asUser(alice, async (ctx) => ctx.blobs.put(own, bytes, 'text/csv')),
      asUser(alice, async (ctx) => ctx.blobs.put(foreign, bytes, 'text/csv')),
      asUser(alice, async (ctx) => ctx.blobs.signedUrl(foreign, 60)),
      asUser(alice, async (ctx) => ctx.blobs.signedUrl(`${alice.userId}/../${foreign}`, 60)),
    ]);
    expect(results).toStrictEqual(['ok', 'permission_denied', 'permission_denied', 'permission_denied']);
  });
});
