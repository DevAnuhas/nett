/**
 * Reading App Store Connect's state for the planner. The fake answers only the exact path and query
 * the reader must send, so dropping an `include` or a filter fails here instead of letting setup
 * post a duplicate that Apple refuses.
 */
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

function fakeClient(routes: Map<string, JsonApiDocument>): AscClient {
  return {
    get: async (path, query) => {
      const doc = routes.get(routeKey(path, query));
      if (doc === undefined) throw new AscError(`GET ${path}`, 404, 'NOT_FOUND', '');
      return doc;
    },
    post: async () => {
      throw new Error('read-only');
    },
  };
}

const BUNDLES_QUERY = {
  'filter[identifier]': 'com.nettsavings.app,com.nettsavings.app.widgets,com.nettsavings.app.share',
  include: 'bundleIdCapabilities',
  limit: '200',
};
const APPS = routeKey('/v1/apps', { 'filter[bundleId]': 'com.nettsavings.app' });
const BUNDLES = routeKey('/v1/bundleIds', BUNDLES_QUERY);
const GROUPS = routeKey('/v1/apps/app1/subscriptionGroups', {
  include: 'subscriptionGroupLocalizations,subscriptions',
  limit: '50',
});
const SUB_TEXTS = routeKey('/v1/subscriptions/s1/subscriptionLocalizations');
const SUB_AVAILABILITY = routeKey('/v1/subscriptions/s1/subscriptionAvailability');
const TERRITORIES = routeKey('/v1/subscriptionAvailabilities/av1/availableTerritories', { limit: '200' });
const BETA = routeKey('/v1/apps/app1/betaGroups', { limit: '200' });

const APP_FOUND: JsonApiDocument = {
  data: [{ id: 'app1', type: 'apps', attributes: { bundleId: 'com.nettsavings.app' } }],
};

const BUNDLE_DOC: JsonApiDocument = {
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
    // A longer identifier the filter may also return: not ours, ignored.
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

const GROUPS_DOC: JsonApiDocument = {
  data: [
    {
      id: 'g1',
      type: 'subscriptionGroups',
      attributes: { referenceName: 'Nett' },
      relationships: {
        subscriptionGroupLocalizations: { data: [{ type: 'subscriptionGroupLocalizations', id: 'gl1' }] },
        subscriptions: { data: [{ type: 'subscriptions', id: 's1' }] },
      },
    },
  ],
  included: [
    { type: 'subscriptionGroupLocalizations', id: 'gl1', attributes: { locale: 'en-GB', name: 'Nett' } },
    {
      type: 'subscriptions',
      id: 's1',
      attributes: { productId: 'com.nettsavings.app.monthly', subscriptionPeriod: 'ONE_MONTH' },
    },
  ],
};

function fullRoutes(availability: JsonApiDocument | null): Map<string, JsonApiDocument> {
  const routes = new Map<string, JsonApiDocument>([
    [BUNDLES, { data: [] }],
    [APPS, APP_FOUND],
    [GROUPS, GROUPS_DOC],
    [
      SUB_TEXTS,
      { data: [{ id: 'sl1', attributes: { locale: 'en-GB', name: 'Nett', description: 'All of Nett' } }] },
    ],
    [TERRITORIES, { data: [{ id: 'LKA', type: 'territories' }] }],
    [BETA, { data: [{ id: 'bg1', attributes: { name: 'Nett team' } }] }],
  ]);
  if (availability !== null) routes.set(SUB_AVAILABILITY, availability);
  return routes;
}

async function territoriesRead(availability: JsonApiDocument | null): Promise<unknown> {
  const state = await readStoreState(fakeClient(fullRoutes(availability)), NETT_STORE);
  return state.app?.subscriptionGroups[0]?.subscriptions[0]?.territories;
}

describe('readStoreState', () => {
  it('reads our bundle ids with their capabilities, and no app before the record exists', async () => {
    const client = fakeClient(
      new Map<string, JsonApiDocument>([
        [BUNDLES, BUNDLE_DOC],
        [APPS, { data: [] }],
      ]),
    );
    await expect(readStoreState(client, NETT_STORE)).resolves.toStrictEqual({
      bundleIds: [
        { id: 'b1', identifier: 'com.nettsavings.app', capabilities: ['APP_GROUPS', 'IN_APP_PURCHASE'] },
      ],
      app: null,
    });
  });

  it('reads groups, subscriptions, their texts, availability and TestFlight groups', async () => {
    const state = await readStoreState(
      fakeClient(fullRoutes({ data: { id: 'av1', type: 'subscriptionAvailabilities' } })),
      NETT_STORE,
    );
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

  it('reads availability that was never set as null, whether Apple answers 404 or no data', async () => {
    await expect(territoriesRead(null)).resolves.toBeNull();
    await expect(territoriesRead({ data: null })).resolves.toBeNull();
  });

  it('lets any other error through instead of guessing', async () => {
    await expect(readStoreState(fakeClient(new Map()), NETT_STORE)).rejects.toBeInstanceOf(AscError);
  });
});

describe('readAppId and readBuildVersions', () => {
  it('finds the app by its exact bundle id, or null before the record exists', async () => {
    await expect(readAppId(fakeClient(new Map([[APPS, APP_FOUND]])), 'com.nettsavings.app')).resolves.toBe(
      'app1',
    );
    await expect(
      readAppId(fakeClient(new Map([[APPS, { data: [] }]])), 'com.nettsavings.app'),
    ).resolves.toBeNull();
  });

  it('never takes another app the filter returned', async () => {
    const other = {
      data: [{ id: 'app9', type: 'apps', attributes: { bundleId: 'com.nettsavings.app.other' } }],
    };
    await expect(readAppId(fakeClient(new Map([[APPS, other]])), 'com.nettsavings.app')).resolves.toBeNull();
  });

  it("reads the latest uploads' build numbers for that app only", async () => {
    const builds = routeKey('/v1/builds', {
      'filter[app]': 'app1',
      'fields[builds]': 'version',
      sort: '-uploadedDate',
      limit: '200',
    });
    const client = fakeClient(
      new Map([
        [
          builds,
          {
            data: [
              { id: 'u2', attributes: { version: '12' } },
              { id: 'u1', attributes: { version: '11' } },
              { id: 'u0' },
            ],
          },
        ],
      ]),
    );
    await expect(readBuildVersions(client, 'app1')).resolves.toStrictEqual(['12', '11', '']);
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
