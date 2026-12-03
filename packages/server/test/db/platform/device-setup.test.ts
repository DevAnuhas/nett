/**
 * One device per setup: "Add the nett Shortcut" re-issues the token of the device the setup just
 * made instead of making a second one, but never the token of a device that has been heard from (a
 * phone may be using it). Renaming and revoking are the calls that tidy up a setup that already
 * made two. ARCHITECTURE.md §8, D-054.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  createDevice,
  listDevices,
  reissueDeviceToken,
  renameDevice,
  revokeDevice,
} from '../../../src/access.ts';
import { sha256Hex } from '../../../src/platform/tokens.ts';
import { resolveDeviceToken } from '../../../src/system.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import { outcomes } from './outcomes.ts';
import type { TestUser } from '../helpers.ts';

/** Device ids a token resolves to (null when it no longer works). Resolving marks the device used. */
async function resolvesTo(token: string): Promise<string | null> {
  const resolved = await resolveDeviceToken(testSql(), token);
  return resolved?.deviceId ?? null;
}

/** A promise and the function that settles it: holds a transaction open until the test says. */
function gate(): { opened: Promise<void>; open: () => void } {
  const resolvers: (() => void)[] = [];
  // oxlint-disable-next-line promise/avoid-new -- a gate the test opens by hand; no API returns one
  const opened = new Promise<void>((resolve) => {
    resolvers.push(resolve);
  });
  return {
    opened,
    open: () => {
      for (const resolve of resolvers) resolve();
    },
  };
}

/** Resolves once a backend running a statement that contains `fragment` waits on a lock. */
async function waitsOnLock(fragment: string): Promise<void> {
  await vi.waitFor(async () => {
    const [row] = await testSql()<{ n: number }[]>`
      select count(*)::integer as n from pg_stat_activity
      where wait_event_type = 'Lock' and query like ${`%${fragment}%`}`;
    expect(row?.n).toBeGreaterThan(0);
  });
}

/** [id, name] of the user's active devices whose name starts with `prefix`. */
async function activeNamed(user: TestUser, prefix: string): Promise<string[][]> {
  const listed = await asUser(user, async (ctx) => listDevices(ctx));
  return listed.filter((d) => d.revokedAt === null && d.name.startsWith(prefix)).map((d) => [d.id, d.name]);
}

describe('re-issuing a device token', () => {
  let alice: TestUser;
  let bob: TestUser;
  let demo: TestUser;

  beforeAll(async () => {
    [alice, bob, demo] = await Promise.all([
      createTestUser('setup-alice'),
      createTestUser('setup-bob'),
      createTestUser('setup-demo'),
    ]);
    await testSql()`update nett.profiles set is_demo = true where owner_id = ${demo.userId}`;
  });

  afterAll(async () => {
    await deleteTestUsers(alice, bob, demo);
  });

  it('gives a device that never sent anything a new token, and the old one stops working', async () => {
    const first = await asUser(alice, async (ctx) => createDevice(ctx, 'iPhone 14 Pro'));
    const again = await asUser(alice, async (ctx) => reissueDeviceToken(ctx, first.item.id));
    expect({
      sameDevice: [again.item.id, again.item.name, again.item.createdAt],
      sameToken: again.token === first.token,
      format: again.token.startsWith('nett_dev_'),
      prefix: again.item.tokenPrefix === again.token.slice(0, again.item.tokenPrefix.length),
      oldResolves: await resolvesTo(first.token),
      newResolves: await resolvesTo(again.token),
    }).toStrictEqual({
      sameDevice: [first.item.id, 'iPhone 14 Pro', first.item.createdAt],
      sameToken: false,
      format: true,
      prefix: true,
      oldResolves: null,
      newResolves: first.item.id,
    });
    const listed = await asUser(alice, async (ctx) => listDevices(ctx));
    expect(listed.filter((d) => d.name === 'iPhone 14 Pro').map((d) => d.id)).toStrictEqual([first.item.id]);
  });

  it('refuses once the device has been heard from: a phone may be using its token', async () => {
    const { item, token } = await asUser(alice, async (ctx) => createDevice(ctx, 'Working phone'));
    await expect(resolvesTo(token)).resolves.toBe(item.id);
    await expect(
      outcomes([asUser(alice, async (ctx) => reissueDeviceToken(ctx, item.id))]),
    ).resolves.toStrictEqual(['conflict']);
    await expect(resolvesTo(token)).resolves.toBe(item.id);
  });

  // "One update" is the claim: a phone's first send and a re-issue at the same moment never leave
  // the phone with a dead token. Each side holds the device's row while the other waits on it.
  it('a first send holding the device makes a re-issue at that moment a conflict; its token stays', async () => {
    const { item, token } = await asUser(alice, async (ctx) => createDevice(ctx, 'Racing phone'));
    const hash = await sha256Hex(token);
    const held = gate();
    const release = gate();
    const send = testSql().begin(async (tx) => {
      const rows = await tx<{ device_id: string }[]>`
        select device_id from nett.resolve_device_token(${hash})`;
      held.open();
      await release.opened;
      return rows.map((r) => r.device_id);
    });
    await held.opened;
    const reissue = outcomes([asUser(alice, async (ctx) => reissueDeviceToken(ctx, item.id))]);
    await waitsOnLock('set token_hash');
    release.open();
    expect({ send: await send, reissue: await reissue, after: await resolvesTo(token) }).toStrictEqual({
      send: [item.id],
      reissue: ['conflict'],
      after: item.id,
    });
  });

  it('a send with the old token while a re-issue holds the device is refused once it commits', async () => {
    const { item, token } = await asUser(alice, async (ctx) => createDevice(ctx, 'Re-issued phone'));
    const held = gate();
    const release = gate();
    const reissue = asUser(alice, async (ctx) => {
      const again = await reissueDeviceToken(ctx, item.id);
      held.open();
      await release.opened;
      return again.token;
    });
    await held.opened;
    const send = resolvesTo(token);
    await waitsOnLock('from nett.resolve_device_token');
    release.open();
    const fresh = await reissue;
    expect({ old: await send, fresh: await resolvesTo(fresh) }).toStrictEqual({ old: null, fresh: item.id });
  });

  it('refuses revoked, unknown, malformed and other people’s devices, and the demo', async () => {
    const revoked = await asUser(alice, async (ctx) => createDevice(ctx, 'Revoked'));
    await asUser(alice, async (ctx) => revokeDevice(ctx, revoked.item.id));
    const bobs = await asUser(bob, async (ctx) => createDevice(ctx, 'Bob’s phone'));
    const results = await outcomes([
      asUser(alice, async (ctx) => reissueDeviceToken(ctx, revoked.item.id)),
      asUser(alice, async (ctx) => reissueDeviceToken(ctx, crypto.randomUUID())),
      asUser(alice, async (ctx) => reissueDeviceToken(ctx, 'not-a-uuid')),
      asUser(alice, async (ctx) => reissueDeviceToken(ctx, bobs.item.id)),
      asUser(demo, async (ctx) => reissueDeviceToken(ctx, crypto.randomUUID())),
    ]);
    expect(results).toStrictEqual(['not_found', 'not_found', 'not_found', 'not_found', 'permission_denied']);
    await expect(resolvesTo(bobs.token)).resolves.toBe(bobs.item.id);
  });
});

describe('renaming a device', () => {
  let carol: TestUser;
  let dave: TestUser;
  let demo: TestUser;

  beforeAll(async () => {
    [carol, dave, demo] = await Promise.all([
      createTestUser('rename-carol'),
      createTestUser('rename-dave'),
      createTestUser('rename-demo'),
    ]);
    await testSql()`update nett.profiles set is_demo = true where owner_id = ${demo.userId}`;
  });

  afterAll(async () => {
    await deleteTestUsers(carol, dave, demo);
  });

  // The demo is one shared workspace: like adding a device or re-issuing a token, renaming is refused.
  it('refuses to rename a device in the demo', async () => {
    const [phone] = await testSql()<{ id: string }[]>`
      insert into nett.devices (owner_id, name, token_hash, token_prefix)
      values (${demo.userId}, 'Demo phone', ${await sha256Hex(crypto.randomUUID())}, 'nett_dev_dem')
      returning id`;
    await expect(
      outcomes([asUser(demo, async (ctx) => renameDevice(ctx, String(phone?.id), 'Renamed'))]),
    ).resolves.toStrictEqual(['permission_denied']);
    const [after] = await asUser(demo, async (ctx) => listDevices(ctx));
    expect(after?.name).toBe('Demo phone');
  });

  it('renames an active device and keeps its token', async () => {
    const { item, token } = await asUser(carol, async (ctx) => createDevice(ctx, 'iPhone'));
    const renamed = await asUser(carol, async (ctx) => renameDevice(ctx, item.id, '  iPhone   14 Pro '));
    expect([renamed.id, renamed.name, renamed.tokenPrefix]).toStrictEqual([
      item.id,
      'iPhone 14 Pro',
      item.tokenPrefix,
    ]);
    await expect(resolveDeviceToken(testSql(), token)).resolves.toMatchObject({
      deviceId: item.id,
      deviceName: 'iPhone 14 Pro',
    });
  });

  it('validates the name and refuses revoked, unknown and other people’s devices', async () => {
    const { item } = await asUser(carol, async (ctx) => createDevice(ctx, 'To rename'));
    const revoked = await asUser(carol, async (ctx) => createDevice(ctx, 'Gone'));
    await asUser(carol, async (ctx) => revokeDevice(ctx, revoked.item.id));
    const daves = await asUser(dave, async (ctx) => createDevice(ctx, 'Dave’s phone'));
    const results = await outcomes([
      asUser(carol, async (ctx) => renameDevice(ctx, item.id, '   ')),
      asUser(carol, async (ctx) => renameDevice(ctx, item.id, 'x'.repeat(61))),
      asUser(carol, async (ctx) => renameDevice(ctx, revoked.item.id, 'Back')),
      asUser(carol, async (ctx) => renameDevice(ctx, crypto.randomUUID(), 'Nobody')),
      asUser(carol, async (ctx) => renameDevice(ctx, daves.item.id, 'Mine now')),
    ]);
    expect(results).toStrictEqual(['invalid_input', 'invalid_input', 'not_found', 'not_found', 'not_found']);
    const [dave1] = await asUser(dave, async (ctx) => listDevices(ctx));
    expect(dave1?.name).toBe('Dave’s phone');
  });

  // The tidy-up for a setup that made two devices: keep the one the shortcut uses, under the name
  // the person typed, and revoke the other.
  it('merges a setup’s two devices: renames the one the shortcut uses and revokes the other', async () => {
    const typed = await asUser(carol, async (ctx) => createDevice(ctx, 'iPad Air'));
    const used = await asUser(carol, async (ctx) => createDevice(ctx, 'iPad'));
    await expect(resolvesTo(used.token)).resolves.toBe(used.item.id);
    await asUser(carol, async (ctx) => {
      await revokeDevice(ctx, typed.item.id);
      return renameDevice(ctx, used.item.id, 'iPad Air');
    });
    await expect(activeNamed(carol, 'iPad')).resolves.toStrictEqual([[used.item.id, 'iPad Air']]);
    await expect(Promise.all([resolvesTo(used.token), resolvesTo(typed.token)])).resolves.toStrictEqual([
      used.item.id,
      null,
    ]);
  });
});
