/**
 * The App Store Connect setup planner (docs/appstore/README.md): from what Nett wants and what App
 * Store Connect has, the next requests to make. Pure; `setup.ts` applies a plan, reads again and
 * plans again until nothing is left, so a step that needs an id made by an earlier step waits a round.
 */
import { describe, expect, it } from 'vitest';
import { NETT_STORE } from '../../../../../scripts/appstore/config.ts';
import type {
  PlannedRequest,
  SetupPlan,
  StoreState,
  SubscriptionState,
} from '../../../../../scripts/appstore/plan.ts';
import { planSetup } from '../../../../../scripts/appstore/plan.ts';

type App = NonNullable<StoreState['app']>;

const EMPTY: StoreState = { bundleIds: [], app: null };
const WANTED_LOCALIZATION = {
  locale: 'en-GB',
  name: 'Nett',
  description: 'All of Nett, renewed every month',
};

function subscription(over: Partial<SubscriptionState> = {}): SubscriptionState {
  return {
    id: 's1',
    productId: NETT_STORE.subscription.productId,
    period: NETT_STORE.subscription.period,
    localizations: NETT_STORE.subscription.localizations.map((l) => ({ ...l })),
    territories: [...NETT_STORE.subscription.territories],
    ...over,
  };
}

function app(over: Partial<App> = {}): App {
  return {
    id: 'app1',
    subscriptionGroups: [
      {
        id: 'g1',
        referenceName: NETT_STORE.subscriptionGroup.referenceName,
        localizations: NETT_STORE.subscriptionGroup.localizations.map((l) => ({ ...l })),
        subscriptions: [subscription()],
      },
    ],
    betaGroups: [{ id: 'bg1', name: NETT_STORE.betaGroup.name }],
    ...over,
  };
}

function bundles(capabilitiesOfApp?: string[]): StoreState['bundleIds'] {
  return NETT_STORE.bundleIds.map((wanted, i) => ({
    id: `b${i}`,
    identifier: wanted.identifier,
    capabilities: i === 0 && capabilitiesOfApp !== undefined ? capabilitiesOfApp : [...wanted.capabilities],
  }));
}

function stateWith(over: Partial<StoreState> = {}): StoreState {
  return { bundleIds: bundles(), app: app(), ...over };
}

function withSubscription(over: Partial<SubscriptionState>): StoreState {
  return stateWith({
    app: app({
      subscriptionGroups: [
        {
          id: 'g1',
          referenceName: NETT_STORE.subscriptionGroup.referenceName,
          localizations: NETT_STORE.subscriptionGroup.localizations.map((l) => ({ ...l })),
          subscriptions: [subscription(over)],
        },
      ],
    }),
  });
}

function byText(a: string, b: string): number {
  return a.localeCompare(b);
}

function routes(plan: SetupPlan): string[] {
  return plan.requests.map((r) => `${r.method} ${r.path}`).toSorted(byText);
}

function capabilityTypes(plan: SetupPlan): string[] {
  return plan.requests
    .map((r) => /"capabilityType":"(?<type>\w+)"/u.exec(JSON.stringify(r.body))?.groups?.type ?? '')
    .toSorted(byText);
}

function bodyFor(plan: SetupPlan, path: string): unknown {
  return plan.requests.find((r) => r.path === path)?.body;
}

function bodyMentioning(plan: SetupPlan, text: string): unknown {
  return plan.requests.find((r) => JSON.stringify(r.body).includes(text))?.body;
}

function withoutSummaries(plan: SetupPlan): Omit<PlannedRequest, 'summary'>[] {
  return plan.requests.map(({ summary: _summary, ...request }) => request);
}

function summaries(plan: SetupPlan): string[] {
  return plan.requests.map((r) => r.summary);
}

describe('planSetup', () => {
  it('plans nothing when everything is in place (a second run is a no-op)', () => {
    expect(planSetup(NETT_STORE, stateWith())).toStrictEqual({ requests: [], blocked: [], differs: [] });
  });

  it('registers every missing bundle id first, and waits for the app record before the subscription', () => {
    const plan = planSetup(NETT_STORE, EMPTY);
    expect(routes(plan)).toStrictEqual(NETT_STORE.bundleIds.map(() => 'POST /v1/bundleIds'));
    expect(bodyMentioning(plan, '"com.nettsavings.app"')).toStrictEqual({
      data: {
        type: 'bundleIds',
        attributes: { identifier: 'com.nettsavings.app', name: 'Nett', platform: 'IOS' },
      },
    });
    expect(plan.blocked).toStrictEqual([expect.stringMatching(/app record.*website/iu)]);
  });

  it('enables only the missing capabilities, with Sign in with Apple as the primary app id', () => {
    const plan = planSetup(NETT_STORE, stateWith({ bundleIds: bundles(['APP_GROUPS']) }));
    expect(routes(plan)).toStrictEqual(Array.from({ length: 3 }, () => 'POST /v1/bundleIdCapabilities'));
    expect(capabilityTypes(plan)).toStrictEqual([
      'APPLE_ID_AUTH',
      'ASSOCIATED_DOMAINS',
      'PUSH_NOTIFICATIONS',
    ]);
    expect(bodyMentioning(plan, 'APPLE_ID_AUTH')).toMatchObject({
      data: {
        attributes: {
          settings: [{ key: 'APPLE_ID_AUTH_APP_CONSENT', options: [{ key: 'PRIMARY_APP_CONSENT' }] }],
        },
        relationships: { bundleId: { data: { type: 'bundleIds', id: 'b0' } } },
      },
    });
  });

  it('creates the subscription group when there is none', () => {
    const plan = planSetup(NETT_STORE, stateWith({ app: app({ subscriptionGroups: [] }) }));
    expect(routes(plan)).toStrictEqual(['POST /v1/subscriptionGroups']);
    expect(bodyFor(plan, '/v1/subscriptionGroups')).toStrictEqual({
      data: {
        type: 'subscriptionGroups',
        attributes: { referenceName: NETT_STORE.subscriptionGroup.referenceName },
        relationships: { app: { data: { type: 'apps', id: 'app1' } } },
      },
    });
  });

  it('then names the group and creates the subscription in it', () => {
    const empty = {
      id: 'g1',
      referenceName: NETT_STORE.subscriptionGroup.referenceName,
      localizations: [],
      subscriptions: [],
    };
    const plan = planSetup(NETT_STORE, stateWith({ app: app({ subscriptionGroups: [empty] }) }));
    expect(routes(plan)).toStrictEqual(['POST /v1/subscriptionGroupLocalizations', 'POST /v1/subscriptions']);
    expect(bodyFor(plan, '/v1/subscriptions')).toStrictEqual({
      data: {
        type: 'subscriptions',
        attributes: {
          name: NETT_STORE.subscription.referenceName,
          productId: NETT_STORE.subscription.productId,
          subscriptionPeriod: 'ONE_MONTH',
          familySharable: false,
          groupLevel: 1,
        },
        relationships: { group: { data: { type: 'subscriptionGroups', id: 'g1' } } },
      },
    });
  });

  it('adds the subscription text and the Sri Lanka-only availability once the subscription exists', () => {
    const plan = planSetup(NETT_STORE, withSubscription({ localizations: [], territories: null }));
    expect(routes(plan)).toStrictEqual([
      'POST /v1/subscriptionAvailabilities',
      'POST /v1/subscriptionLocalizations',
    ]);
    expect(bodyFor(plan, '/v1/subscriptionAvailabilities')).toStrictEqual({
      data: {
        type: 'subscriptionAvailabilities',
        attributes: { availableInNewTerritories: false },
        relationships: {
          subscription: { data: { type: 'subscriptions', id: 's1' } },
          availableTerritories: { data: [{ type: 'territories', id: 'LKA' }] },
        },
      },
    });
  });

  it('never overwrites what someone changed in App Store Connect: it reports the difference', () => {
    const plan = planSetup(
      NETT_STORE,
      withSubscription({
        localizations: [{ ...WANTED_LOCALIZATION, description: 'Edited by hand' }],
        territories: ['LKA', 'IND'],
        period: 'ONE_YEAR',
      }),
    );
    expect(plan.requests).toStrictEqual([]);
    expect(plan.differs).toStrictEqual([
      expect.stringMatching(/period/u),
      expect.stringMatching(/description/u),
      expect.stringMatching(/territories/u),
    ]);
  });

  it('never makes a second group or product when the group was renamed by hand', () => {
    const renamed = { ...app().subscriptionGroups[0]!, referenceName: 'Renamed by hand' };
    const plan = planSetup(NETT_STORE, stateWith({ app: app({ subscriptionGroups: [renamed] }) }));
    expect(plan.requests).toStrictEqual([]);
    expect(plan.differs).toStrictEqual([expect.stringMatching(/group reference name/u)]);
  });

  it('creates the internal TestFlight group when it is missing', () => {
    const plan = planSetup(NETT_STORE, stateWith({ app: app({ betaGroups: [] }) }));
    expect(withoutSummaries(plan)).toStrictEqual([
      {
        method: 'POST',
        path: '/v1/betaGroups',
        body: {
          data: {
            type: 'betaGroups',
            attributes: {
              name: NETT_STORE.betaGroup.name,
              isInternalGroup: true,
              hasAccessToAllBuilds: true,
            },
            relationships: { app: { data: { type: 'apps', id: 'app1' } } },
          },
        },
      },
    ]);
    expect(summaries(plan)).toStrictEqual([expect.stringMatching(/TestFlight/u)]);
  });

  it('keeps the subscription texts within App Store Connect limits', () => {
    const names = NETT_STORE.subscription.localizations.map((l) => l.name.length);
    const descriptions = NETT_STORE.subscription.localizations.map((l) => l.description.length);
    const groupNames = NETT_STORE.subscriptionGroup.localizations.map((l) => l.name.length);
    expect(Math.min(...names)).toBeGreaterThanOrEqual(2);
    expect(Math.max(...names, ...groupNames)).toBeLessThanOrEqual(30);
    expect(Math.max(...descriptions)).toBeLessThanOrEqual(45);
  });

  it('keeps identifiers and reference names within App Store Connect limits', () => {
    expect(NETT_STORE.bundleIds.every((b) => /^[A-Za-z0-9 ]+$/u.test(b.name))).toBe(true);
    expect(NETT_STORE.subscription.referenceName.length).toBeLessThanOrEqual(64);
    expect(NETT_STORE.subscription.productId).toMatch(/^[A-Za-z0-9._-]{1,100}$/u);
  });
});
