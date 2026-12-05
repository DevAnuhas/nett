/**
 * access.ts + system.ts against Postgres: tokens are shown once and stored hashed, resolution
 * treats unknown/revoked/expired/malformed alike, every id goes through RLS, the demo refuses
 * credentials. ARCHITECTURE.md §8.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AI_DISCLOSURE_VERSION } from '@nett/core/ai-disclosure.ts';
import {
  MAX_ACTIVE_DEVICES,
  MAX_PUSH_SUBSCRIPTIONS,
  createAgentToken,
  createDevice,
  deletePushSubscription,
  getProfile,
  listAgentTokens,
  listAudit,
  listDevices,
  listOAuthGrants,
  revokeAgentToken,
  revokeDevice,
  revokeOAuthGrant,
  savePushSubscription,
  updateProfile,
  upsertOAuthGrant,
} from '../../../src/access.ts';
import type { ProfilePatch } from '../../../src/access.ts';
import {
  listOwnersForJobs,
  resolveAgentToken,
  resolveDeviceToken,
  resolveOAuthGrant,
} from '../../../src/system.ts';
import { one } from '../../../src/db.ts';
import { sha256Hex } from '../../../src/platform/tokens.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import { outcomes } from './outcomes.ts';
import type { TestUser } from '../helpers.ts';

const DAY = 86_400_000;
const PUSH_KEYS = { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) };

/** A synthetic endpoint on a real push service host (never contacted: nothing sends here). */
function fcmEndpoint(): string {
  return `https://fcm.googleapis.com/fcm/send/${crypto.randomUUID()}`;
}

async function pushOwners(endpoint: string): Promise<string[]> {
  const rows = await testSql()<{ owner_id: string }[]>`
    select owner_id from nett.push_subscriptions where endpoint = ${endpoint}`;
  return rows.map((r) => r.owner_id);
}

async function revokedAt(deviceId: string): Promise<number> {
  const rows = await testSql()<
    { revoked_at: Date }[]
  >`select revoked_at from nett.devices where id = ${deviceId}`;
  return rows[0]!.revoked_at.getTime();
}

describe('devices', () => {
  let alice: TestUser;
  let bob: TestUser;

  beforeAll(async () => {
    alice = await createTestUser('dev-alice');
    bob = await createTestUser('dev-bob');
  });

  afterAll(async () => {
    await deleteTestUsers(alice, bob);
  });

  it('creates a device whose token is shown once', async () => {
    const created = await asUser(alice, async (ctx) => createDevice(ctx, '  My   iPhone '));
    expect(created.token).toMatch(/^nett_dev_[0-9A-Za-z]{32}$/u);
    expect(created.item).toMatchObject({
      name: 'My iPhone',
      tokenPrefix: created.token.slice(0, 12),
      revokedAt: null,
      lastUsedAt: null,
      smsCount: 0,
    });
  });

  it('stores only the sha256 of the token', async () => {
    const created = await asUser(alice, async (ctx) => createDevice(ctx, 'Hash check'));
    const rows = await testSql()<{ token_hash: string; json: string }[]>`
      select token_hash, row_to_json(d)::text as json from nett.devices d where id = ${created.item.id}`;
    expect(rows[0]!.token_hash).toBe(await sha256Hex(created.token));
    expect(rows[0]!.json).not.toContain(created.token.slice(12));
  });

  it('resolves a valid device token to its owner and records last use', async () => {
    const { item, token } = await asUser(alice, async (ctx) => createDevice(ctx, 'Resolver'));
    await expect(resolveDeviceToken(testSql(), token)).resolves.toStrictEqual({
      userId: alice.userId,
      deviceId: item.id,
      deviceName: 'Resolver',
      recentCount: 0,
    });
    const listed = await asUser(alice, async (ctx) => listDevices(ctx));
    expect(listed.find((d) => d.id === item.id)?.lastUsedAt).not.toBeNull();
  });

  it('answers null for unknown, malformed, revoked and agent tokens alike', async () => {
    const { item, token } = await asUser(alice, async (ctx) => createDevice(ctx, 'To revoke'));
    const pat = await asUser(alice, async (ctx) => createAgentToken(ctx, { name: 'pat', scope: 'read' }));
    await asUser(alice, async (ctx) => revokeDevice(ctx, item.id));
    const candidates = [
      token,
      `nett_dev_${'A'.repeat(32)}`,
      'nett_dev_short',
      '',
      pat.token,
      `${token} `,
      token.toUpperCase(),
    ];
    const results = await Promise.all(candidates.map(async (c) => resolveDeviceToken(testSql(), c)));
    expect(results).toStrictEqual(candidates.map(() => null));
  });

  it('revokes idempotently and keeps the device listed as revoked', async () => {
    const { item } = await asUser(alice, async (ctx) => createDevice(ctx, 'Old phone'));
    await asUser(alice, async (ctx) => revokeDevice(ctx, item.id));
    const first = await revokedAt(item.id);
    await asUser(alice, async (ctx) => revokeDevice(ctx, item.id));
    await expect(revokedAt(item.id)).resolves.toBe(first);
    const listed = await asUser(alice, async (ctx) => listDevices(ctx));
    expect(listed.find((d) => d.id === item.id)?.revokedAt).not.toBeNull();
  });

  it("cannot see or revoke another user's device", async () => {
    const { item, token } = await asUser(alice, async (ctx) => createDevice(ctx, 'Private'));
    const bobsList = await asUser(bob, async (ctx) => listDevices(ctx));
    expect(bobsList.map((d) => d.id)).not.toContain(item.id);
    await expect(asUser(bob, async (ctx) => revokeDevice(ctx, item.id))).rejects.toMatchObject({
      code: 'not_found',
    });
    await expect(resolveDeviceToken(testSql(), token)).resolves.toMatchObject({ userId: alice.userId });
  });

  it('reports malformed and unknown ids as not found', async () => {
    const ids = ['', 'nope', "1' or '1'='1", crypto.randomUUID()];
    const results = await outcomes(
      ids.map(async (id) => asUser(alice, async (ctx) => revokeDevice(ctx, id))),
    );
    expect(results).toStrictEqual(results.map(() => 'not_found'));
  });

  it('validates device names', async () => {
    const names = ['', '    ', 'x'.repeat(61), 'bad\u0000name', 'del\u007Fname'];
    const results = await outcomes(
      names.map(async (name) => asUser(alice, async (ctx) => createDevice(ctx, name))),
    );
    expect(results).toStrictEqual(results.map(() => 'invalid_input'));
  });

  it('counts SMS originals per device', async () => {
    const { item } = await asUser(alice, async (ctx) => createDevice(ctx, 'Counter'));
    await asUser(alice, async ({ tx }) => {
      await tx`insert into nett.originals (kind, fingerprint, sender, body, received_at, via, device_id)
               values ('sms', ${crypto.randomUUID()}, 'COMBANK', 'synthetic', now(), 'test', ${item.id}),
                      ('sms', ${crypto.randomUUID()}, 'COMBANK', 'synthetic', now(), 'test', ${item.id})`;
    });
    const listed = await asUser(alice, async (ctx) => listDevices(ctx));
    expect(listed.find((d) => d.id === item.id)?.smsCount).toBe(2);
  });

  it('caps active devices per user', async () => {
    const carol = await createTestUser('dev-carol');
    try {
      await asUser(carol, async (ctx) =>
        Promise.all(
          Array.from({ length: MAX_ACTIVE_DEVICES }, async (_, i) => createDevice(ctx, `Phone ${i}`)),
        ),
      );
      await expect(asUser(carol, async (ctx) => createDevice(ctx, 'One too many'))).rejects.toMatchObject({
        code: 'invalid_input',
      });
      const [first] = await asUser(carol, async (ctx) => listDevices(ctx));
      await asUser(carol, async (ctx) => revokeDevice(ctx, first!.id));
      await expect(asUser(carol, async (ctx) => createDevice(ctx, 'Replacement'))).resolves.toMatchObject({
        item: { name: 'Replacement' },
      });
    } finally {
      await deleteTestUsers(carol);
    }
  });
});

describe('agent tokens', () => {
  let alice: TestUser;
  let bob: TestUser;

  beforeAll(async () => {
    alice = await createTestUser('pat-alice');
    bob = await createTestUser('pat-bob');
  });

  afterAll(async () => {
    await deleteTestUsers(alice, bob);
  });

  it.each(['read', 'read_write'] as const)('creates a %s token that resolves to its scope', async (scope) => {
    const { item, token } = await asUser(alice, async (ctx) =>
      createAgentToken(ctx, { name: `Agent ${scope}`, scope }),
    );
    expect(token).toMatch(/^nett_pat_[0-9A-Za-z]{40}$/u);
    expect(item).toMatchObject({ scope, expiresAt: null, revokedAt: null, tokenPrefix: token.slice(0, 12) });
    await expect(resolveAgentToken(testSql(), token)).resolves.toStrictEqual({
      userId: alice.userId,
      tokenId: item.id,
      tokenName: `Agent ${scope}`,
      scope,
    });
  });

  it('sets expiry from the request clock and stops resolving once expired', async () => {
    const now = new Date(Date.now() - 10 * DAY);
    const { item, token } = await asUser(
      alice,
      async (ctx) => createAgentToken(ctx, { name: 'Short', scope: 'read', expiresInDays: 3 }),
      { now },
    );
    expect(item.expiresAt).toBe(new Date(now.getTime() + 3 * DAY).toISOString());
    await expect(resolveAgentToken(testSql(), token)).resolves.toBeNull();
  });

  it('stops resolving once revoked; revoked, unknown and malformed look the same', async () => {
    const { item, token } = await asUser(alice, async (ctx) =>
      createAgentToken(ctx, { name: 'Revoke me', scope: 'read_write', expiresInDays: 30 }),
    );
    await expect(resolveAgentToken(testSql(), token)).resolves.not.toBeNull();
    await asUser(alice, async (ctx) => revokeAgentToken(ctx, item.id));
    const candidates = [token, `nett_pat_${'z'.repeat(40)}`, 'nett_pat_', 'Bearer x'];
    const results = await Promise.all(candidates.map(async (c) => resolveAgentToken(testSql(), c)));
    expect(results).toStrictEqual(candidates.map(() => null));
  });

  it('validates name, scope and expiry', async () => {
    const bad = [
      { name: '', scope: 'read' },
      { name: 'x', scope: 'admin' },
      { name: 'x', scope: 'read', expiresInDays: 0 },
      { name: 'x', scope: 'read', expiresInDays: 366 },
      { name: 'x', scope: 'read', expiresInDays: 1.5 },
      { name: 'x', scope: 'read', expiresInDays: -1 },
    ];
    const results = await outcomes(
      bad.map(async (input) =>
        asUser(alice, async (ctx) =>
          // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- runtime validation of values the type forbids
          createAgentToken(ctx, input as Parameters<typeof createAgentToken>[1]),
        ),
      ),
    );
    expect(results).toStrictEqual(results.map(() => 'invalid_input'));
  });

  it('keeps tokens private to their owner', async () => {
    const { item } = await asUser(alice, async (ctx) =>
      createAgentToken(ctx, { name: 'Mine', scope: 'read' }),
    );
    const bobs = await asUser(bob, async (ctx) => listAgentTokens(ctx));
    expect(bobs.map((t) => t.id)).not.toContain(item.id);
    await expect(asUser(bob, async (ctx) => revokeAgentToken(ctx, item.id))).rejects.toMatchObject({
      code: 'not_found',
    });
  });
});

describe('demo workspace', () => {
  let demo: TestUser;

  beforeAll(async () => {
    demo = await createTestUser('demo');
    await testSql()`update nett.profiles set is_demo = true where owner_id = ${demo.userId}`;
  });

  afterAll(async () => {
    await deleteTestUsers(demo);
  });

  it('refuses devices, agent tokens and OAuth grants', async () => {
    const results = await outcomes([
      asUser(demo, async (ctx) => createDevice(ctx, 'Phone')),
      asUser(demo, async (ctx) => createAgentToken(ctx, { name: 'Agent', scope: 'read' })),
      asUser(demo, async (ctx) =>
        upsertOAuthGrant(ctx, { clientId: 'client-1', clientName: 'Agent', scope: 'read' }),
      ),
    ]);
    expect(results).toStrictEqual(['permission_denied', 'permission_denied', 'permission_denied']);
    const counts = await testSql()<{ n: number }[]>`
      select (select count(*) from nett.devices where owner_id = ${demo.userId})
           + (select count(*) from nett.agent_tokens where owner_id = ${demo.userId})
           + (select count(*) from nett.oauth_grants where owner_id = ${demo.userId}) as n`;
    expect(counts[0]!.n).toBe(0);
  });

  it('reports isDemo on the profile and in job enumeration', async () => {
    await expect(asUser(demo, async (ctx) => getProfile(ctx))).resolves.toMatchObject({ isDemo: true });
    const owners = await listOwnersForJobs(testSql());
    expect(owners.find((o) => o.userId === demo.userId)).toStrictEqual({
      userId: demo.userId,
      timeZone: 'Asia/Colombo',
      digestHour: 20,
      cashCheckWeekday: 0,
      isDemo: true,
    });
  });
});

describe('oauth grants', () => {
  let alice: TestUser;
  let bob: TestUser;

  beforeAll(async () => {
    alice = await createTestUser('oauth-alice');
    bob = await createTestUser('oauth-bob');
  });

  afterAll(async () => {
    await deleteTestUsers(alice, bob);
  });

  it('grants a client and resolves its scope', async () => {
    const clientId = `client-${crypto.randomUUID()}`;
    const granted = await asUser(alice, async (ctx) =>
      upsertOAuthGrant(ctx, { clientId, clientName: 'Sample Agent', scope: 'read' }),
    );
    expect(granted).toMatchObject({ clientId, clientName: 'Sample Agent', scope: 'read', revokedAt: null });
    await expect(resolveOAuthGrant(testSql(), alice.userId, clientId)).resolves.toStrictEqual({
      grantId: granted.id,
      clientName: 'Sample Agent',
      scope: 'read',
    });
  });

  it('changes scope in place, revokes, and re-grants the same row', async () => {
    const clientId = `client-${crypto.randomUUID()}`;
    const granted = await asUser(alice, async (ctx) =>
      upsertOAuthGrant(ctx, { clientId, clientName: 'Sample Agent', scope: 'read' }),
    );
    const widened = await asUser(alice, async (ctx) =>
      upsertOAuthGrant(ctx, { clientId, clientName: 'Sample Agent', scope: 'read_write' }),
    );
    expect(widened).toMatchObject({ id: granted.id, scope: 'read_write' });
    await asUser(alice, async (ctx) => revokeOAuthGrant(ctx, granted.id));
    await expect(resolveOAuthGrant(testSql(), alice.userId, clientId)).resolves.toBeNull();
    const regranted = await asUser(alice, async (ctx) =>
      upsertOAuthGrant(ctx, { clientId, clientName: null, scope: 'read' }),
    );
    expect(regranted).toMatchObject({ id: granted.id, revokedAt: null, clientName: null });
    const listed = await asUser(alice, async (ctx) => listOAuthGrants(ctx));
    expect(listed.filter((g) => g.clientId === clientId)).toHaveLength(1);
  });

  it('never resolves a grant for another user or another client', async () => {
    const clientId = `client-${crypto.randomUUID()}`;
    await asUser(alice, async (ctx) => upsertOAuthGrant(ctx, { clientId, clientName: null, scope: 'read' }));
    const results = await Promise.all([
      resolveOAuthGrant(testSql(), bob.userId, clientId),
      resolveOAuthGrant(testSql(), alice.userId, `${clientId}-x`),
      resolveOAuthGrant(testSql(), 'not-a-uuid', clientId),
      resolveOAuthGrant(testSql(), alice.userId, ''),
    ]);
    expect(results).toStrictEqual([null, null, null, null]);
  });
});

describe('profile', () => {
  let alice: TestUser;

  beforeAll(async () => {
    alice = await createTestUser('profile');
  });

  afterAll(async () => {
    await deleteTestUsers(alice);
  });

  it('returns defaults, the own email and onboarding flags', async () => {
    // Its own user: other tests in this file change alice's profile, in any order.
    const fresh = await createTestUser('profile-fresh');
    try {
      await expect(asUser(fresh, async (ctx) => getProfile(ctx))).resolves.toStrictEqual({
        userId: fresh.userId,
        email: fresh.email,
        displayName: null,
        baseCurrency: 'LKR',
        timeZone: 'Asia/Colombo',
        pushThresholdMajor: 10_000,
        digestHour: 20,
        cashCheckWeekday: 0,
        onboarding: {
          accountsDone: false,
          shortcutDone: false,
          firstImportDone: false,
          agentDone: false,
          dismissed: false,
          continued: { accountsDone: false, shortcutDone: false, firstImportDone: false, agentDone: false },
        },
        isDemo: false,
        trackFrom: null,
        aiEnabled: true,
        aiConsent: null,
        aiConsented: false,
        aiDisclosureVersion: AI_DISCLOSURE_VERSION,
      });
    } finally {
      await deleteTestUsers(fresh);
    }
  });

  it('updates fields and merges onboarding flags', async () => {
    const updated = await asUser(alice, async (ctx) => {
      await updateProfile(ctx, { onboarding: { accountsDone: true } });
      return updateProfile(ctx, {
        displayName: '  Sample   Person ',
        timeZone: 'Europe/London',
        pushThresholdMajor: 2500,
        digestHour: 21,
        cashCheckWeekday: 6,
        onboarding: { shortcutDone: true },
      });
    });
    expect(updated).toMatchObject({
      displayName: 'Sample Person',
      timeZone: 'Europe/London',
      pushThresholdMajor: 2500,
      digestHour: 21,
      cashCheckWeekday: 6,
      onboarding: { accountsDone: true, shortcutDone: true, firstImportDone: false },
    });
    const cleared = await asUser(alice, async (ctx) => updateProfile(ctx, { displayName: '   ' }));
    expect(cleared).toMatchObject({ displayName: null, timeZone: 'Europe/London' });
  });

  it('rejects invalid values without changing anything', async () => {
    const before = await asUser(alice, async (ctx) => getProfile(ctx));
    const bad: ProfilePatch[] = [
      { timeZone: 'Mars/Olympus' },
      { timeZone: '' },
      { digestHour: 24 },
      { digestHour: -1 },
      { cashCheckWeekday: 7 },
      { pushThresholdMajor: -5 },
      { pushThresholdMajor: 1.5 },
      { displayName: 'x'.repeat(81) },
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- runtime validation of values the type forbids
      { onboarding: { dismissed: 'yes' as unknown as boolean } },
    ];
    const results = await outcomes(
      bad.map(async (patch) => asUser(alice, async (ctx) => updateProfile(ctx, patch))),
    );
    expect(results).toStrictEqual(results.map(() => 'invalid_input'));
    await expect(asUser(alice, async (ctx) => getProfile(ctx))).resolves.toStrictEqual(before);
  });
});

/**
 * Setup progress reflects what exists, not only which onboarding screens were tapped through:
 * an owner who adds accounts or imports from the normal screens has done those steps (D-034).
 */
/** The four setup steps as getProfile reports them (without the dismissed flag). */
async function setupSteps(user: TestUser) {
  return asUser(user, async (ctx) => {
    const profile = await getProfile(ctx);
    const { dismissed: _dismissed, continued: _continued, ...rest } = profile.onboarding;
    return rest;
  });
}

async function addAccount(user: TestUser, kind: 'bank' | 'credit_card' | 'cash', archived = false) {
  await asUser(user, async ({ tx }) => {
    await tx`
      insert into nett.accounts (kind, name, currency, archived_at)
      values (${kind}, ${`Sample ${kind}`}, 'LKR', ${archived ? new Date() : null})`;
  });
}

async function addImport(user: TestUser, status: 'reconciled' | 'held' | 'failed' | 'duplicate_file') {
  await asUser(user, async ({ tx, userId }) => {
    const fp = crypto.randomUUID();
    const original = one(
      await tx<{ id: string }[]>`
        insert into nett.originals (kind, fingerprint, storage_path, received_at, via)
        values ('statement', ${fp}, ${`${userId}/statements/${fp}.csv`}, now(), 'test') returning id`,
    ).id;
    await tx`
      insert into nett.statement_imports (original_id, bank_code, format, status)
      values (${original}, 'testbank', 'test-v1', ${status})`;
  });
}

describe('profile setup steps from what exists', () => {
  it('counts each step once the thing exists, with no flag set', async () => {
    const owner = await createTestUser('setup-facts');
    try {
      await expect(setupSteps(owner)).resolves.toStrictEqual({
        accountsDone: false,
        shortcutDone: false,
        firstImportDone: false,
        agentDone: false,
      });
      await addAccount(owner, 'bank');
      await asUser(owner, async (ctx) => createDevice(ctx, 'Sample phone'));
      await addImport(owner, 'reconciled');
      await asUser(owner, async (ctx) => createAgentToken(ctx, { name: 'Sample agent', scope: 'read' }));
      await expect(setupSteps(owner)).resolves.toStrictEqual({
        accountsDone: true,
        shortcutDone: true,
        firstImportDone: true,
        agentDone: true,
      });
    } finally {
      await deleteTestUsers(owner);
    }
  });

  it('counts a card account, a held import and an OAuth connection', async () => {
    const owner = await createTestUser('setup-alt');
    try {
      await addAccount(owner, 'credit_card');
      await addImport(owner, 'held');
      await asUser(owner, async (ctx) =>
        upsertOAuthGrant(ctx, { clientId: 'sample-client', clientName: 'Sample Agent', scope: 'read' }),
      );
      await expect(setupSteps(owner)).resolves.toMatchObject({
        accountsDone: true,
        firstImportDone: true,
        agentDone: true,
      });
    } finally {
      await deleteTestUsers(owner);
    }
  });

  it('ignores cash-only or archived accounts, failed imports and revoked connections', async () => {
    const owner = await createTestUser('setup-ignored');
    try {
      await addAccount(owner, 'cash');
      await addAccount(owner, 'bank', true);
      await addImport(owner, 'failed');
      await addImport(owner, 'duplicate_file');
      await asUser(owner, async (ctx) => {
        const device = await createDevice(ctx, 'Old phone');
        await revokeDevice(ctx, device.item.id);
        const token = await createAgentToken(ctx, { name: 'Old agent', scope: 'read' });
        await revokeAgentToken(ctx, token.item.id);
        const grant = await upsertOAuthGrant(ctx, {
          clientId: 'old-client',
          clientName: 'Old Agent',
          scope: 'read',
        });
        await revokeOAuthGrant(ctx, grant.id);
      });
      await expect(setupSteps(owner)).resolves.toStrictEqual({
        accountsDone: false,
        shortcutDone: false,
        firstImportDone: false,
        agentDone: false,
      });
    } finally {
      await deleteTestUsers(owner);
    }
  });

  it('stops counting an agent token once it has expired', async () => {
    const owner = await createTestUser('setup-expiry');
    try {
      await asUser(owner, async (ctx) =>
        createAgentToken(ctx, { name: 'Short-lived', scope: 'read', expiresInDays: 1 }),
      );
      const agentDone = async (now: Date) => {
        const profile = await asUser(owner, async (ctx) => getProfile(ctx), { now });
        return profile.onboarding.agentDone;
      };
      const day = 24 * 60 * 60 * 1000;
      await expect(agentDone(new Date())).resolves.toBe(true);
      await expect(agentDone(new Date(Date.now() + 2 * day))).resolves.toBe(false);
    } finally {
      await deleteTestUsers(owner);
    }
  });

  it('reports what exists as done, apart from the steps the owner continued past', async () => {
    const owner = await createTestUser('setup-continued');
    try {
      await addAccount(owner, 'bank');
      await asUser(owner, async (ctx) => updateProfile(ctx, { onboarding: { shortcutDone: true } }));
      const profile = await asUser(owner, async (ctx) => getProfile(ctx));
      expect(profile.onboarding).toMatchObject({ accountsDone: true, shortcutDone: true });
      expect(profile.onboarding.continued).toStrictEqual({
        accountsDone: false,
        shortcutDone: true,
        firstImportDone: false,
        agentDone: false,
      });
    } finally {
      await deleteTestUsers(owner);
    }
  });

  it('keeps a step the owner marked done even when nothing exists yet', async () => {
    const owner = await createTestUser('setup-flag');
    try {
      await asUser(owner, async (ctx) => updateProfile(ctx, { onboarding: { shortcutDone: true } }));
      await expect(setupSteps(owner)).resolves.toStrictEqual({
        accountsDone: false,
        shortcutDone: true,
        firstImportDone: false,
        agentDone: false,
      });
    } finally {
      await deleteTestUsers(owner);
    }
  });

  it('does not count another owner’s things', async () => {
    const owner = await createTestUser('setup-mine');
    const other = await createTestUser('setup-other');
    try {
      await addAccount(other, 'bank');
      await addImport(other, 'reconciled');
      await asUser(other, async (ctx) => createDevice(ctx, 'Their phone'));
      await expect(setupSteps(owner)).resolves.toStrictEqual({
        accountsDone: false,
        shortcutDone: false,
        firstImportDone: false,
        agentDone: false,
      });
    } finally {
      await deleteTestUsers(owner, other);
    }
  });
});

describe('audit log', () => {
  let alice: TestUser;
  let bob: TestUser;

  beforeAll(async () => {
    alice = await createTestUser('audit-alice');
    bob = await createTestUser('audit-bob');
  });

  afterAll(async () => {
    await deleteTestUsers(alice, bob);
  });

  it('pages newest first and shows only the owner entries', async () => {
    await asUser(alice, async ({ tx }) => {
      await tx`insert into nett.audit_log (actor_type, action, outcome)
               select 'web', 'test.page.' || i, 'ok' from generate_series(0, 4) i order by i`;
    });
    await asUser(bob, async ({ tx }) => {
      await tx`insert into nett.audit_log (actor_type, action, outcome) values ('web', 'test.bob', 'ok')`;
    });
    const first = await asUser(alice, async (ctx) => listAudit(ctx, { limit: 3 }));
    expect(first.map((e) => e.action)).toStrictEqual(['test.page.4', 'test.page.3', 'test.page.2']);
    const second = await asUser(alice, async (ctx) => listAudit(ctx, { limit: 3, before: first.at(-1)!.id }));
    expect(second.map((e) => e.action)).toStrictEqual(['test.page.1', 'test.page.0']);
    expect(second[0]).toMatchObject({ actorType: 'web', outcome: 'ok', targetType: null });
  });

  it('validates paging input', async () => {
    const results = await outcomes(
      [{ limit: 0 }, { limit: 201 }, { before: 0 }, { before: 1.5 }].map(async (opts) =>
        asUser(alice, async (ctx) => listAudit(ctx, opts)),
      ),
    );
    expect(results).toStrictEqual(results.map(() => 'invalid_input'));
  });
});

describe('push subscriptions', () => {
  let alice: TestUser;
  let bob: TestUser;

  beforeAll(async () => {
    alice = await createTestUser('push-alice');
    bob = await createTestUser('push-bob');
  });

  afterAll(async () => {
    await deleteTestUsers(alice, bob);
  });

  it('saves, updates and deletes a subscription', async () => {
    const endpoint = fcmEndpoint();
    await asUser(alice, async (ctx) =>
      savePushSubscription(ctx, { endpoint, ...PUSH_KEYS, userAgent: 'Test UA' }),
    );
    await asUser(alice, async (ctx) =>
      savePushSubscription(ctx, { endpoint, ...PUSH_KEYS, auth: 'c'.repeat(22) }),
    );
    const rows = await testSql()<{ auth: string }[]>`
      select auth from nett.push_subscriptions where endpoint = ${endpoint}`;
    expect(rows.map((r) => r.auth)).toStrictEqual(['c'.repeat(22)]);
    await asUser(alice, async (ctx) => deletePushSubscription(ctx, endpoint));
    await asUser(alice, async (ctx) => deletePushSubscription(ctx, endpoint));
    await expect(pushOwners(endpoint)).resolves.toStrictEqual([]);
  });

  it('moves an endpoint to the user who subscribes on that browser last', async () => {
    const endpoint = fcmEndpoint();
    await asUser(alice, async (ctx) => savePushSubscription(ctx, { endpoint, ...PUSH_KEYS }));
    await asUser(bob, async (ctx) => savePushSubscription(ctx, { endpoint, ...PUSH_KEYS }));
    await expect(pushOwners(endpoint)).resolves.toStrictEqual([bob.userId]);
  });

  it("cannot delete another user's subscription", async () => {
    const endpoint = fcmEndpoint();
    await asUser(alice, async (ctx) => savePushSubscription(ctx, { endpoint, ...PUSH_KEYS }));
    await asUser(bob, async (ctx) => deletePushSubscription(ctx, endpoint));
    await expect(pushOwners(endpoint)).resolves.toStrictEqual([alice.userId]);
  });

  it('rejects endpoints and keys that are not web push shaped', async () => {
    const bad = [
      { endpoint: 'http://fcm.googleapis.com/fcm/send/x', ...PUSH_KEYS },
      { endpoint: 'not a url', ...PUSH_KEYS },
      { endpoint: `https://fcm.googleapis.com/${'x'.repeat(1000)}`, ...PUSH_KEYS },
      { endpoint: 'https://user:pass@fcm.googleapis.com/fcm/send/x', ...PUSH_KEYS },
      { endpoint: 'https://fcm.googleapis.com/fcm/send/x', p256dh: 'short', auth: PUSH_KEYS.auth },
      {
        endpoint: 'https://fcm.googleapis.com/fcm/send/x',
        p256dh: PUSH_KEYS.p256dh,
        auth: 'has space in it',
      },
    ];
    const results = await outcomes(
      bad.map(async (sub) => asUser(alice, async (ctx) => savePushSubscription(ctx, sub))),
    );
    expect(results).toStrictEqual(results.map(() => 'invalid_input'));
  });

  it('accepts the browser push services and nothing else', async () => {
    const accepted = [
      `https://fcm.googleapis.com/fcm/send/${crypto.randomUUID()}`,
      `https://updates.push.services.mozilla.com/wpush/v2/${crypto.randomUUID()}`,
      `https://web.push.apple.com/${crypto.randomUUID()}`,
      `https://wns2-par02p.notify.windows.com/w/?token=${crypto.randomUUID()}`,
    ];
    const refused = [
      'https://internal-service.example/hook',
      'https://localhost/push',
      'https://127.0.0.1/push',
      'https://169.254.169.254/latest/meta-data',
      'https://fcm.googleapis.com:8443/fcm/send/x',
      'https://fcm.googleapis.com.evil.example/fcm/send/x',
      'https://notfcm.googleapis.com/fcm/send/x',
      'https://evilpush.apple.com/x',
      'https://push.apple.com/x',
      'https://notify.windows.com.evil.example/x',
    ];
    const results = await outcomes(
      [...accepted, ...refused].map(async (endpoint) =>
        asUser(bob, async (ctx) => savePushSubscription(ctx, { endpoint, ...PUSH_KEYS })),
      ),
    );
    expect(results).toStrictEqual([...accepted.map(() => 'ok'), ...refused.map(() => 'invalid_input')]);
  });

  it(`caps subscriptions at ${MAX_PUSH_SUBSCRIPTIONS} per user, even when they arrive together`, async () => {
    const carol = await createTestUser('push-cap');
    const save = async (endpoint: string) =>
      asUser(carol, async (ctx) => savePushSubscription(ctx, { endpoint, ...PUSH_KEYS }));
    try {
      const endpoints = Array.from({ length: MAX_PUSH_SUBSCRIPTIONS + 5 }, () => fcmEndpoint());
      const results = await outcomes(endpoints.map(async (endpoint) => save(endpoint)));
      expect(results.toSorted()).toStrictEqual([
        ...Array.from({ length: 5 }, () => 'conflict'),
        ...Array.from({ length: MAX_PUSH_SUBSCRIPTIONS }, () => 'ok'),
      ]);
      const kept = one(
        await testSql()<{ endpoint: string }[]>`
          select endpoint from nett.push_subscriptions where owner_id = ${carol.userId} limit 1`,
      ).endpoint;
      // At the cap, re-saving a subscription the user already has still works; a new one does not.
      await expect(outcomes([save(kept), save(fcmEndpoint())])).resolves.toStrictEqual(['ok', 'conflict']);
      // Removing one makes room again.
      await asUser(carol, async (ctx) => deletePushSubscription(ctx, kept));
      await expect(outcomes([save(fcmEndpoint())])).resolves.toStrictEqual(['ok']);
    } finally {
      await deleteTestUsers(carol);
    }
  });

  it('refuses subscriptions for the shared demo workspace', async () => {
    const demo = await createTestUser('push-demo');
    try {
      await testSql()`update nett.profiles set is_demo = true where owner_id = ${demo.userId}`;
      const attempt = asUser(demo, async (ctx) =>
        savePushSubscription(ctx, { endpoint: fcmEndpoint(), ...PUSH_KEYS }),
      );
      await expect(outcomes([attempt])).resolves.toStrictEqual(['permission_denied']);
      await expect(
        testSql()`select 1 from nett.push_subscriptions where owner_id = ${demo.userId}`,
      ).resolves.toHaveLength(0);
    } finally {
      await deleteTestUsers(demo);
    }
  });
});
