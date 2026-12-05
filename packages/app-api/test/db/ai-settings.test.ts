/**
 * The AI switch and consent through /v1/me (docs/ai.md §8, §10.1): the app reads and writes what
 * the web does (access.getProfile, access.updateProfile). Consent names the disclosure version the
 * app showed; only the current one is recorded, with the server's time. Fresh plain users; each
 * test makes its own.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { AI_DISCLOSURE } from '@nett/core/ai-disclosure.ts';
import { access } from '@nett/server';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { appApi, auditRows, errorCode, field } from './kit.ts';
import type { Api } from './kit.ts';

/** An ISO 8601 instant with an offset, as the server writes `at`. */
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/u;
const OUT_OF_DATE =
  'This explanation of how Nett uses AI is out of date. Show the current one, then try again.';

/** The four AI fields as the web reads them (access.getProfile), not through the app API. */
async function webAi(me: TestUser): Promise<unknown> {
  const profile = await asUser(me, async (ctx) => access.getProfile(ctx));
  const { aiEnabled, aiConsent, aiConsented, aiDisclosureVersion } = profile;
  return { aiEnabled, aiConsent, aiConsented, aiDisclosureVersion };
}

function ai(reply: unknown): unknown {
  return {
    aiEnabled: field(reply, 'aiEnabled'),
    aiConsent: field(reply, 'aiConsent'),
    aiConsented: field(reply, 'aiConsented'),
    aiDisclosureVersion: field(reply, 'aiDisclosureVersion'),
  };
}

/** A new person's fields: on, never agreed, which does not count while people need the notice. */
const NEW_PERSON = {
  aiEnabled: true,
  aiConsent: null,
  aiConsented: false,
  aiDisclosureVersion: AI_DISCLOSURE.version,
};

describe('the AI switch and consent through /v1/me', () => {
  const users: TestUser[] = [];

  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function setup(label: string): Promise<{ me: TestUser; api: Api }> {
    const me = await createTestUser(label);
    users.push(me);
    return { me, api: await appApi() };
  }

  it('reads the switch on and no consent for a new person, as the web does', async () => {
    const { me, api } = await setup('app-ai-read');
    const reply = await api.call(me, 'GET', '/v1/me');
    expect(reply.status).toBe(200);
    expect(ai(reply)).toStrictEqual(NEW_PERSON);
    await expect(webAi(me)).resolves.toStrictEqual(ai(reply));
  });

  it('records the current version with the server time and turns AI on, audited once', async () => {
    const { me, api } = await setup('app-ai-agree');
    const reply = await api.call(me, 'PATCH', '/v1/me', {
      body: { aiEnabled: true, aiConsent: { version: AI_DISCLOSURE.version } },
    });
    expect(reply.status).toBe(200);
    expect(ai(reply)).toMatchObject({
      aiEnabled: true,
      aiConsent: { version: AI_DISCLOSURE.version },
      aiConsented: true,
    });
    expect(field(reply, 'aiConsent', 'at')).toMatch(ISO_INSTANT);
    await expect(webAi(me)).resolves.toStrictEqual(ai(reply));
    await expect(auditRows(me, (r) => [r.action, r.outcome])).resolves.toStrictEqual([
      ['app.update_profile', 'ok'],
    ]);
  });

  it('refuses any other version in words, and writes nothing', async () => {
    const { me, api } = await setup('app-ai-old');
    const reply = await api.call(me, 'PATCH', '/v1/me', {
      body: { aiEnabled: true, aiConsent: { version: '2026-01-01-draft' } },
    });
    expect(reply.status).toBe(400);
    expect(errorCode(reply)).toBe('invalid_input');
    expect(field(reply, 'error', 'message')).toBe(OUT_OF_DATE);
    await expect(webAi(me)).resolves.toStrictEqual(NEW_PERSON);
  });

  it('turns AI off on its own and keeps the consent; on again needs no new consent', async () => {
    const { me, api } = await setup('app-ai-off');
    const agreed = await api.call(me, 'PATCH', '/v1/me', {
      body: { aiEnabled: true, aiConsent: { version: AI_DISCLOSURE.version } },
    });
    const off = await api.call(me, 'PATCH', '/v1/me', { body: { aiEnabled: false } });
    expect(off.status).toBe(200);
    expect(ai(off)).toStrictEqual({
      ...NEW_PERSON,
      aiEnabled: false,
      aiConsent: field(agreed, 'aiConsent'),
      aiConsented: true,
    });
    const on = await api.call(me, 'PATCH', '/v1/me', { body: { aiEnabled: true } });
    expect(ai(on)).toStrictEqual({ ...NEW_PERSON, aiConsent: field(agreed, 'aiConsent'), aiConsented: true });
    await expect(webAi(me)).resolves.toStrictEqual(ai(on));
  });

  it.each([
    ['a switch that is not true or false', { aiEnabled: 'yes' }],
    ['a consent with no version', { aiConsent: {} }],
    ['an empty version', { aiConsent: { version: '' } }],
    ['a version over 64 characters', { aiConsent: { version: 'v'.repeat(65) } }],
    [
      'a consent that sets its own time',
      { aiConsent: { version: AI_DISCLOSURE.version, at: '2026-01-01T00:00:00Z' } },
    ],
    ['a consent that is not an object', { aiConsent: AI_DISCLOSURE.version }],
  ])('refuses %s before the use-case runs, and writes nothing', async (_label, body) => {
    const { me, api } = await setup('app-ai-bad');
    const reply = await api.call(me, 'PATCH', '/v1/me', { body });
    expect(reply.status).toBe(400);
    expect(errorCode(reply)).toBe('invalid_input');
    await expect(webAi(me)).resolves.toStrictEqual(NEW_PERSON);
  });

  it('refuses any AI change from the demo, and still changes its other settings', async () => {
    const { me, api } = await setup('app-ai-demo');
    await testSql()`update nett.profiles set is_demo = true where owner_id = ${me.userId}`;
    const reply = await api.call(me, 'PATCH', '/v1/me', { body: { aiEnabled: false } });
    expect(reply.status).toBe(403);
    expect(field(reply, 'error', 'message')).toBe('AI settings are not available in the demo workspace');
    const digest = await api.call(me, 'PATCH', '/v1/me', { body: { digestHour: 7 } });
    expect(ai(digest)).toStrictEqual(NEW_PERSON);
  });
});
