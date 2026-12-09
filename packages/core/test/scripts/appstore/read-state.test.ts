import { describe, expect, it } from 'vitest';
import type { AscClient, JsonApiDocument } from '../../../../../scripts/appstore/asc-client.ts';
import { AscError } from '../../../../../scripts/appstore/asc-client.ts';
import { NETT_STORE } from '../../../../../scripts/appstore/config.ts';
import {
  nextBuildNumber,
  readAppId,
  readBuildVersions,
  readStoreState,
} from '../../../../../scripts/appstore/read-state.ts';

function routeKey(path: string, query?: Record<string, string>): string {
  return query === undefined ? path : `${path}?${new URLSearchParams(query).toString()}`;
}

/** A read-only fake: answers GETs from a map of "path?query" to documents; 404s otherwise. */
function fakeClient(routes: Record<string, JsonApiDocument>): AscClient & { asked: string[] } {
  const asked: string[] = [];
  const get = async (path: string, query?: Record<string, string>) => {
    const k = routeKey(path, query);
    asked.push(k);
    const doc = routes[k] ?? routes[path];
    if (doc === undefined) throw new AscError(`GET ${path}`, 404, 'NOT_FOUND', '');
    return doc;
  };
  return {
    asked,
    get,
    getAll: async (path, query) => {
      const doc = await get(path, query);
      return Array.isArray(doc.data) ? (doc.data as unknown[]) : [];
    },
    post: async () => {
      throw new Error('read-only');
    },
    patch: async () => {
      throw new Error('read-only');
    },
  };
}

const BUNDLES = {
  data: [
    {
      id: 'b1',
      type: 'bundleIds',
      attributes: { identifier: 'com.nettsavings.app' },
      relationships: {
        bundleIdCapabilities: {
          data: [
            { type: 'bundleIdCapabilities', id: 'c1' },
            { type: 'bundleIdCapabilities', id: 'c2' },
          ],
        },
      },
    },
    // A prefix match App Store Connect may also return: not ours, ignored.
    {
      id: 'bx',
      type: 'bundleIds',
      attributes: { identifier: 'com.nettsavings.app.extra' },
      relationships: {},
    },
  ],
  included: [
    { type: 'bundleIdCapabilities', id: 'c1', attributes: { capabilityType: 'APP_GROUPS' } },
    { type: 'bundleIdCapabilities', id: 'c2', attributes: { capabilityType: 'IN_APP_PURCHASE' } },
  ],
};

describe('readStoreState', () => {
  it('reads bundle ids with their capabilities, and no app before the record exists', async () => {
    const client = fakeClient({ '/v1/bundleIds': BUNDLES, '/v1/apps': { data: [] } });
    await expect(readStoreState(client, NETT_STORE)).resolves.toStrictEqual({
      bundleIds: [
        { id: 'b1', identifier: 'com.nettsavings.app', capabilities: ['APP_GROUPS', 'IN_APP_PURCHASE'] },
      ],
      app: null,
    });
  });

  it('reads groups, subscriptions, their texts, availability and TestFlight groups', async () => {
    const client = fakeClient({
      '/v1/bundleIds': { data: [] },
      '/v1/apps': { data: [{ id: 'app1', type: 'apps' }] },
      '/v1/apps/app1/subscriptionGroups': {
        data: [
          {
            id: 'g1',
            type: 'subscriptionGroups',
            attributes: { referenceName: 'Nett' },
            relationships: {
              subscriptionGroupLocalizations: {
                data: [{ type: 'subscriptionGroupLocalizations', id: 'gl1' }],
              },
              subscriptions: { data: [{ type: 'subscriptions', id: 's1' }] },
            },
          },
        ],
        included: [
          {
            type: 'subscriptionGroupLocalizations',
            id: 'gl1',
            attributes: { locale: 'en-GB', name: 'Nett' },
          },
          {
            type: 'subscriptions',
            id: 's1',
            attributes: { productId: 'com.nettsavings.app.monthly', subscriptionPeriod: 'ONE_MONTH' },
          },
        ],
      },
      '/v1/subscriptions/s1/subscriptionLocalizations': {
        data: [{ id: 'sl1', attributes: { locale: 'en-GB', name: 'Nett', description: 'All of Nett' } }],
      },
      '/v1/subscriptions/s1/subscriptionAvailability': {
        data: { id: 'av1', type: 'subscriptionAvailabilities' },
      },
      '/v1/subscriptionAvailabilities/av1/availableTerritories': {
        data: [{ id: 'LKA', type: 'territories' }],
      },
      '/v1/apps/app1/betaGroups': { data: [{ id: 'bg1', attributes: { name: 'Nett team' } }] },
    });
    const state = await readStoreState(client, NETT_STORE);
    expect(state.app).toStrictEqual({
      id: 'app1',
      subscriptionGroups: [
        {
          id: 'g1',
          referenceName: 'Nett',
          localizations: [{ locale: 'en-GB', name: 'Nett' }],
          subscriptions: [
            {
              id: 's1',
              productId: 'com.nettsavings.app.monthly',
              period: 'ONE_MONTH',
              localizations: [{ locale: 'en-GB', name: 'Nett', description: 'All of Nett' }],
              territories: ['LKA'],
            },
          ],
        },
      ],
      betaGroups: [{ id: 'bg1', name: 'Nett team' }],
    });
  });

  it('reads availability that was never set as null (App Store Connect answers 404 or no data)', async () => {
    const base = {
      '/v1/bundleIds': { data: [] },
      '/v1/apps': { data: [{ id: 'app1', type: 'apps' }] },
      '/v1/apps/app1/subscriptionGroups': {
        data: [
          {
            id: 'g1',
            attributes: { referenceName: 'Nett' },
            relationships: { subscriptions: { data: [{ type: 'subscriptions', id: 's1' }] } },
          },
        ],
        included: [
          {
            type: 'subscriptions',
            id: 's1',
            attributes: { productId: 'p', subscriptionPeriod: 'ONE_MONTH' },
          },
        ],
      },
      '/v1/subscriptions/s1/subscriptionLocalizations': { data: [] },
      '/v1/apps/app1/betaGroups': { data: [] },
    };
    const missing = await readStoreState(fakeClient(base), NETT_STORE);
    expect(missing.app?.subscriptionGroups[0]?.subscriptions[0]?.territories).toBeNull();
    const empty = await readStoreState(
      fakeClient({ ...base, '/v1/subscriptions/s1/subscriptionAvailability': { data: null } }),
      NETT_STORE,
    );
    expect(empty.app?.subscriptionGroups[0]?.subscriptions[0]?.territories).toBeNull();
  });

  it('lets any other error through instead of guessing', async () => {
    const client = fakeClient({});
    await expect(readStoreState(client, NETT_STORE)).rejects.toBeInstanceOf(AscError);
  });
});

describe('nextBuildNumber', () => {
  it.each([
    [[], 1],
    [['1'], 2],
    [['9', '10', '2'], 11],
    [['3', '1.2.3', 'beta', ''], 4],
  ])('after %j is %i', (versions, next) => {
    expect(nextBuildNumber(versions)).toBe(next);
  });
});

describe('readAppId and readBuildVersions', () => {
  it('finds the app by bundle id, or null before the record exists', async () => {
    await expect(
      readAppId(fakeClient({ '/v1/apps': { data: [{ id: 'app1', type: 'apps' }] } }), 'x'),
    ).resolves.toBe('app1');
    await expect(readAppId(fakeClient({ '/v1/apps': { data: [] } }), 'x')).resolves.toBeNull();
  });

  it("reads the latest uploads' build numbers for that app only", async () => {
    const client = fakeClient({
      '/v1/builds': {
        data: [
          { id: 'u2', attributes: { version: '12' } },
          { id: 'u1', attributes: { version: '11' } },
          { id: 'u0' },
        ],
      },
    });
    await expect(readBuildVersions(client, 'app1')).resolves.toStrictEqual(['12', '11', '']);
    expect(client.asked[0]).toContain('filter%5Bapp%5D=app1');
  });
});
