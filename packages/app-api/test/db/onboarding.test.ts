/**
 * Setup (onboarding) through PATCH /v1/me: the app writes the same flags the web's onboarding
 * writes (access.updateProfile), so a step finished on the iPhone is finished on the web. Fresh
 * plain users (no places, devices, imports or agents), so every derived flag starts false; each
 * test makes its own.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { access } from '@nett/server';
import { asUser, createTestUser, deleteTestUsers } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { appApi, auditRows, errorCode, field } from './kit.ts';
import type { Api } from './kit.ts';

const NONE = Object.freeze({
  accountsDone: false,
  shortcutDone: false,
  firstImportDone: false,
  agentDone: false,
});

/** The profile as the web reads it (access.getProfile), not through the app API. */
async function webOnboarding(me: TestUser): Promise<unknown> {
  const profile = await asUser(me, async (ctx) => access.getProfile(ctx));
  return profile.onboarding;
}

describe('setup flags through patch /v1/me', () => {
  const users: TestUser[] = [];

  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function setup(label: string): Promise<{ me: TestUser; api: Api }> {
    const me = await createTestUser(label);
    users.push(me);
    return { me, api: await appApi() };
  }

  it('finishes steps the web then shows as done, and where its /onboarding resumes', async () => {
    const { me, api } = await setup('app-onb-steps');
    const before = await api.call(me, 'GET', '/v1/me');
    expect(field(before, 'onboarding')).toStrictEqual({ ...NONE, dismissed: false, continued: NONE });
    const reply = await api.call(me, 'PATCH', '/v1/me', {
      body: { onboarding: { accountsDone: true, shortcutDone: true } },
    });
    expect(reply.status).toBe(200);
    const done = { ...NONE, accountsDone: true, shortcutDone: true };
    expect(field(reply, 'onboarding')).toStrictEqual({ ...done, dismissed: false, continued: done });
    await expect(webOnboarding(me)).resolves.toStrictEqual(field(reply, 'onboarding'));
  });

  it('dismisses setup and brings it back, keeping the steps already done', async () => {
    const { me, api } = await setup('app-onb-dismiss');
    await api.call(me, 'PATCH', '/v1/me', { body: { onboarding: { firstImportDone: true } } });
    const dismissed = await api.call(me, 'PATCH', '/v1/me', { body: { onboarding: { dismissed: true } } });
    expect(field(dismissed, 'onboarding')).toMatchObject({ firstImportDone: true, dismissed: true });
    const back = await api.call(me, 'PATCH', '/v1/me', { body: { onboarding: { dismissed: false } } });
    expect(field(back, 'onboarding')).toMatchObject({
      firstImportDone: true,
      dismissed: false,
      continued: { firstImportDone: true },
    });
    await expect(webOnboarding(me)).resolves.toStrictEqual(field(back, 'onboarding'));
  });

  it('changes settings and setup together, audited once as app.update_profile', async () => {
    const { me, api } = await setup('app-onb-both');
    const reply = await api.call(me, 'PATCH', '/v1/me', {
      body: { digestHour: 7, onboarding: { agentDone: true } },
    });
    expect(reply.body).toMatchObject({
      digestHour: 7,
      onboarding: { agentDone: true, continued: { agentDone: true } },
    });
    await expect(auditRows(me, (r) => [r.action, r.outcome, r.detail])).resolves.toStrictEqual([
      ['app.update_profile', 'ok', {}],
    ]);
  });

  it('refuses derived, unknown, non-boolean and empty onboarding; audits each refusal; changes nothing', async () => {
    const { me, api } = await setup('app-onb-bad');
    const bodies = [
      { onboarding: { continued: { accountsDone: true } } },
      { onboarding: { setupDone: true } },
      { onboarding: { accountsDone: 'yes' } },
      { onboarding: {} },
      { onboarding: null },
    ];
    const replies = await Promise.all(bodies.map(async (body) => api.call(me, 'PATCH', '/v1/me', { body })));
    expect(replies.map((r) => `${r.status} ${errorCode(r)}`)).toStrictEqual(
      bodies.map(() => '400 invalid_input'),
    );
    await expect(webOnboarding(me)).resolves.toStrictEqual({ ...NONE, dismissed: false, continued: NONE });
    await expect(auditRows(me, (r) => [r.action, r.outcome, r.detail])).resolves.toStrictEqual(
      bodies.map(() => ['app.update_profile', 'error', { error: 'invalid_input' }]),
    );
  });
});
