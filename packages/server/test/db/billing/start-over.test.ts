/**
 * Start over wipes the workspace and keeps the subscription (docs/billing.md §3): the entitlement is
 * not workspace data, so nett.workspace_kept_tables() lists it and a reset never touches the row.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { getAccess } from '../../../src/billing.ts';
import { resetWorkspace, startOverList } from '../../../src/workspace.ts';
import { asUser, createTestUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { seedEntitlement } from '../../support/billing-fixture.ts';

describe('the subscription through Start over', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  it('keeps the entitlement through a reset', async () => {
    const user = await createTestUser('reset-keeps-sub');
    users.push(user);
    await seedEntitlement(user.userId);
    const before = await asUser(user, async (ctx) => getAccess(ctx));
    await asUser(user, async (ctx) => resetWorkspace(ctx, { trackFrom: '2026-12-01' }), {
      now: new Date('2026-12-10T08:00:00.000Z'),
    });
    await expect(asUser(user, async (ctx) => getAccess(ctx))).resolves.toStrictEqual(before);
    expect(before.state).toBe('trial');
  });

  it('says so on the confirmation: the subscription status is kept, never deleted', () => {
    expect(startOverList('kept')).toContain('Your subscription status');
    expect(startOverList('wiped')).not.toContain('Your subscription status');
  });
});
