import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AI_DISCLOSURE_VERSION } from '@nett/core/ai-disclosure.ts';
import { createTestUser, deleteTestUsers, testSql } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { appApi, errorCode } from './kit.ts';
import type { Api } from './kit.ts';

const QUERY = { capability: 'ai-settings-v1' };
const STALE = '2026-12-07-draft';

describe('opt-in App API profile AI settings', () => {
  let api: Api;
  let owner: TestUser;
  let demo: TestUser;

  beforeAll(async () => {
    api = await appApi();
    owner = await createTestUser('app-profile-ai');
    demo = await createTestUser('app-profile-ai-demo');
    await testSql()`update nett.profiles set is_demo = true where owner_id = ${demo.userId}`;
  });

  afterAll(async () => {
    await deleteTestUsers(owner, demo);
  });

  it('keeps the legacy request and response contract for ordinary and unknown capabilities', async () => {
    const legacy = await api.call(owner, 'GET', '/v1/me');
    const unknown = await api.call(owner, 'GET', '/v1/me', { query: { capability: 'other' } });
    expect(legacy.status).toBe(200);
    expect(legacy.body).not.toHaveProperty('aiDisclosureVersion');
    expect(unknown.body).toStrictEqual(legacy.body);
    const write = await api.call(owner, 'PATCH', '/v1/me', { body: { aiEnabled: false } });
    expect(errorCode(write)).toBe('invalid_input');
  });

  it('requires the current version and returns the server-stamped agreement and switch', async () => {
    const before = await api.call(owner, 'GET', '/v1/me', { query: QUERY });
    expect(before.body).toMatchObject({
      aiConsent: null,
      aiConsented: false,
      aiDisclosureVersion: AI_DISCLOSURE_VERSION,
    });
    const stale = await api.call(owner, 'PATCH', '/v1/me', {
      query: QUERY,
      body: { aiConsent: { version: STALE }, aiEnabled: false },
    });
    expect(errorCode(stale)).toBe('invalid_input');
    const agreed = await api.call(owner, 'PATCH', '/v1/me', {
      query: QUERY,
      body: { aiEnabled: true, aiConsent: { version: AI_DISCLOSURE_VERSION } },
    });
    expect(agreed.body).toMatchObject({
      aiEnabled: true,
      aiConsented: true,
      aiConsent: { version: AI_DISCLOSURE_VERSION, at: api.clock().toISOString() },
    });
    const off = await api.call(owner, 'PATCH', '/v1/me', { query: QUERY, body: { aiEnabled: false } });
    expect(off.body).toMatchObject({ aiEnabled: false, aiConsented: true });
    const legacy = await api.call(owner, 'GET', '/v1/me');
    expect(legacy.body).not.toHaveProperty('aiConsent');
  });

  it('refuses an empty or malformed patch and keeps all demo AI settings read-only', async () => {
    for (const body of [{}, { aiConsent: { version: AI_DISCLOSURE_VERSION, at: 'client-time' } }]) {
      // oxlint-disable-next-line no-await-in-loop -- one request per independent invalid payload
      const reply = await api.call(demo, 'PATCH', '/v1/me', { query: QUERY, body });
      expect(errorCode(reply)).toBe('invalid_input');
    }
    const forbidden = await api.call(demo, 'PATCH', '/v1/me', {
      query: QUERY,
      body: { aiEnabled: false, aiConsent: { version: AI_DISCLOSURE_VERSION } },
    });
    expect(forbidden.status).toBe(403);
    const legacy = await api.call(demo, 'PATCH', '/v1/me', { body: { digestHour: 6 } });
    expect(legacy.status).toBe(200);
    expect(legacy.body).not.toHaveProperty('aiEnabled');
  });
});
