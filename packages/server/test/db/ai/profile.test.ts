/**
 * The switch and consent through the profile use-cases behind GET and PATCH /v1/me (docs/ai.md §8,
 * access.getProfile / updateProfile): AI on by default, consent only to the current disclosure,
 * stamped with the request's time, each person's own, and reset with the demo.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { AI_DISCLOSURE_VERSION } from '@nett/core/ai-disclosure.ts';
import { getProfile, updateProfile } from '../../../src/access.ts';
import type { ProfilePatch } from '../../../src/access.ts';
import { wipeDemoOwner } from '../../../src/system.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { codeOf } from '../platform/outcomes.ts';

const NOW = new Date('2026-12-05T10:15:00.000Z');
const LATER = new Date('2026-12-06T08:00:00.000Z');

async function patch(user: TestUser, change: ProfilePatch, now = NOW) {
  return asUser(user, async (ctx) => updateProfile(ctx, change), { now });
}

/** 'ok', or the code a piece of work failed with. */
async function outcomeOf(work: Promise<unknown>): Promise<string> {
  try {
    await work;
    return 'ok';
  } catch (error) {
    return codeOf(error);
  }
}

/** A body the type forbids, as a client could send it. */
function malformed(body: unknown): ProfilePatch {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- runtime validation of values the type forbids
  return body as ProfilePatch;
}

async function aiColumns(user: TestUser) {
  const [row] = await testSql()<
    { ai_enabled: boolean; ai_consent_version: string | null; ai_consent_at: Date | null }[]
  >`select ai_enabled, ai_consent_version, ai_consent_at from nett.profiles where owner_id = ${user.userId}`;
  return row;
}

describe('the AI switch and consent on the profile', () => {
  const users: TestUser[] = [];
  async function user(label: string): Promise<TestUser> {
    const u = await createTestUser(label);
    users.push(u);
    return u;
  }

  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  it('starts with AI on and no consent', async () => {
    const u = await user('ai-profile-new');
    const profile = await asUser(u, async (ctx) => getProfile(ctx));
    expect({ aiEnabled: profile.aiEnabled, aiConsent: profile.aiConsent }).toStrictEqual({
      aiEnabled: true,
      aiConsent: null,
    });
  });

  it('turns the switch off and on, and returns the profile with it', async () => {
    const u = await user('ai-profile-switch');
    const off = await patch(u, { aiEnabled: false });
    const read = await asUser(u, async (ctx) => getProfile(ctx));
    const on = await patch(u, { aiEnabled: true });
    expect([off.aiEnabled, read.aiEnabled, on.aiEnabled]).toStrictEqual([false, false, true]);
  });

  it('records consent to the current disclosure, stamped with the request time, again on each consent', async () => {
    const u = await user('ai-profile-consent');
    const first = await patch(u, { aiConsent: { version: AI_DISCLOSURE_VERSION } });
    const again = await patch(u, { aiConsent: { version: AI_DISCLOSURE_VERSION } }, LATER);
    expect([first.aiConsent, again.aiConsent]).toStrictEqual([
      { version: AI_DISCLOSURE_VERSION, at: NOW.toISOString() },
      { version: AI_DISCLOSURE_VERSION, at: LATER.toISOString() },
    ]);
  });

  it('refuses consent to any other version, and changes nothing in that patch', async () => {
    const u = await user('ai-profile-stale');
    await patch(u, { aiConsent: { version: AI_DISCLOSURE_VERSION } });
    const before = await aiColumns(u);
    const refusals = await Promise.all(
      [
        { aiConsent: { version: '2026-11-01-draft' }, digestHour: 7 },
        { aiConsent: { version: '' } },
        { aiConsent: null },
        { aiEnabled: 'no' },
      ].map(async (body) => outcomeOf(patch(u, malformed(body)))),
    );
    const [digest] = await testSql()<{ digest_hour: number }[]>`
      select digest_hour from nett.profiles where owner_id = ${u.userId}`;
    expect({ refusals, after: await aiColumns(u), digest: digest?.digest_hour }).toStrictEqual({
      refusals: ['invalid_input', 'invalid_input', 'invalid_input', 'invalid_input'],
      after: before,
      digest: 20,
    });
  });

  it('takes the AI fields with other settings in one patch, leaving unsent fields alone', async () => {
    const u = await user('ai-profile-mixed');
    const both = await patch(u, {
      digestHour: 21,
      aiEnabled: false,
      aiConsent: { version: AI_DISCLOSURE_VERSION },
    });
    const other = await patch(u, { digestHour: 22 });
    expect([
      [both.digestHour, both.aiEnabled, both.aiConsent?.version],
      [other.digestHour, other.aiEnabled, other.aiConsent?.version],
    ]).toStrictEqual([
      [21, false, AI_DISCLOSURE_VERSION],
      [22, false, AI_DISCLOSURE_VERSION],
    ]);
  });

  it("changes only the signed-in person's switch and consent", async () => {
    const a = await user('ai-profile-a');
    const b = await user('ai-profile-b');
    await patch(a, { aiEnabled: false, aiConsent: { version: AI_DISCLOSURE_VERSION } });
    await expect(aiColumns(b)).resolves.toStrictEqual({
      ai_enabled: true,
      ai_consent_version: null,
      ai_consent_at: null,
    });
  });

  it('puts the demo back to AI on and no consent at the nightly reset', async () => {
    const demo = await user('ai-profile-demo');
    // Changed while it was an ordinary workspace: the demo itself refuses AI changes (below).
    await patch(demo, { aiEnabled: false, aiConsent: { version: AI_DISCLOSURE_VERSION } });
    await testSql()`update nett.profiles set is_demo = true where owner_id = ${demo.userId}`;
    await wipeDemoOwner(testSql(), demo.userId);
    await expect(aiColumns(demo)).resolves.toStrictEqual({
      ai_enabled: true,
      ai_consent_version: null,
      ai_consent_at: null,
    });
  });

  it('refuses AI changes in the demo, shared by every visitor, and writes nothing', async () => {
    const demo = await user('ai-profile-demo-fixed');
    await testSql()`update nett.profiles set is_demo = true where owner_id = ${demo.userId}`;
    const outcomes = await Promise.all([
      outcomeOf(patch(demo, { aiEnabled: false })),
      outcomeOf(patch(demo, { aiConsent: { version: AI_DISCLOSURE_VERSION } })),
      outcomeOf(patch(demo, { aiEnabled: true, displayName: 'Demo' })),
    ]);
    expect(outcomes).toStrictEqual(['permission_denied', 'permission_denied', 'permission_denied']);
    await expect(aiColumns(demo)).resolves.toStrictEqual({
      ai_enabled: true,
      ai_consent_version: null,
      ai_consent_at: null,
    });
  });

  it('still lets the demo change what is not AI', async () => {
    const demo = await user('ai-profile-demo-name');
    await testSql()`update nett.profiles set is_demo = true where owner_id = ${demo.userId}`;
    const profile = await patch(demo, { digestHour: 7 });
    expect([profile.digestHour, profile.aiEnabled, profile.aiConsent]).toStrictEqual([7, true, null]);
  });

  it('names the current disclosure on every profile, agreed or not', async () => {
    const u = await user('ai-profile-version');
    const before = await asUser(u, async (ctx) => getProfile(ctx));
    const after = await patch(u, { aiConsent: { version: AI_DISCLOSURE_VERSION } });
    expect([
      before.aiDisclosureVersion,
      before.aiConsented,
      after.aiDisclosureVersion,
      after.aiConsent?.version,
      after.aiConsented,
    ]).toStrictEqual([AI_DISCLOSURE_VERSION, false, AI_DISCLOSURE_VERSION, AI_DISCLOSURE_VERSION, true]);
  });
});
