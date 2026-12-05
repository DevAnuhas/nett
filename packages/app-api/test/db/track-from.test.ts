/**
 * The first day Nett counts through PATCH /v1/me `trackFrom`, with the web's rules
 * (updateProfileAction's shape, then access.updateProfile's requireTrackFrom: a real day, today or
 * earlier in the owner's zone). Each test makes its own user (the light seed).
 *
 * Clock: requests tick a minute from 1 Dec 2026, 10:00 in Colombo, so today is 1 Dec.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { access } from '@nett/server';
import { asUser, deleteTestUsers } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { appApi, auditOutcomes, errorCode, field, tickingClock } from './kit.ts';
import type { Api } from './kit.ts';
import { API_START, seedLightUser } from './seed.ts';

const TODAY = '2026-12-01';

describe('patch /v1/me trackFrom', () => {
  const users: TestUser[] = [];

  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function setup(label: string): Promise<{ me: TestUser; app: Api }> {
    const seeded = await seedLightUser(label);
    users.push(seeded.user);
    return { me: seeded.user, app: await appApi({ now: tickingClock(API_START) }) };
  }

  it('sets the first day Nett counts, as the web’s settings do (audited as app.update_profile)', async () => {
    const { me, app } = await setup('app-track');
    const reply = await app.call(me, 'PATCH', '/v1/me', { body: { trackFrom: '2026-11-01' } });
    expect([reply.status, field(reply, 'trackFrom')]).toStrictEqual([200, '2026-11-01']);
    const web = await asUser(me, async (ctx) => access.getProfile(ctx));
    expect(web.trackFrom).toBe('2026-11-01');
    await expect(auditOutcomes(me)).resolves.toStrictEqual([['app.update_profile', 'ok', '-']]);
  });

  it('takes today, and saves it with setup flags in one call (the setup step’s Continue)', async () => {
    const { me, app } = await setup('app-track-today');
    const reply = await app.call(me, 'PATCH', '/v1/me', {
      body: { trackFrom: TODAY, onboarding: { accountsDone: true } },
    });
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({ trackFrom: TODAY, onboarding: { continued: { accountsDone: true } } });
  });

  it('refuses a day after today in the owner’s zone, or one that is not a date, changing nothing', async () => {
    const { me, app } = await setup('app-track-refused');
    const later = await app.call(me, 'PATCH', '/v1/me', { body: { trackFrom: '2026-12-02' } });
    expect([later.status, errorCode(later), field(later, 'error', 'message')]).toStrictEqual([
      400,
      'invalid_input',
      'Nett can start counting today or earlier, not later',
    ]);
    const unreal = await app.call(me, 'PATCH', '/v1/me', { body: { trackFrom: '2026-02-30' } });
    const cleared = await app.call(me, 'PATCH', '/v1/me', { body: { trackFrom: null } });
    expect([unreal.status, cleared.status]).toStrictEqual([400, 400]);
    const profile = await app.call(me, 'GET', '/v1/me');
    expect(field(profile, 'trackFrom')).toBeNull();
    await expect(auditOutcomes(me)).resolves.toStrictEqual([
      ['app.update_profile', 'error', 'invalid_input'],
      ['app.update_profile', 'error', 'invalid_input'],
      ['app.update_profile', 'error', 'invalid_input'],
    ]);
  });
});
