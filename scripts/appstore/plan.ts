/**
 * The App Store Connect setup planner: from what Nett wants (config.ts) and what App Store Connect
 * has (read by setup.ts), the requests to make next. Pure. A request that needs an id made by an
 * earlier one waits for the next round: setup.ts applies, reads again and plans again until the
 * plan is empty. Anything that already exists but differs is reported, never overwritten, because
 * someone may have changed it in App Store Connect on purpose.
 */
import type { CapabilityType, WantedStore } from './config.ts';

export interface SubscriptionState {
  id: string;
  productId: string;
  period: string;
  localizations: { locale: string; name: string; description: string }[];
  /** Territory ids it is available in; null when availability was never set. */
  territories: string[] | null;
}

export interface StoreState {
  bundleIds: { id: string; identifier: string; capabilities: string[] }[];
  /** Null until the app record exists (it can only be made on App Store Connect's website). */
  app: {
    id: string;
    subscriptionGroups: {
      id: string;
      referenceName: string;
      localizations: { locale: string; name: string }[];
      subscriptions: SubscriptionState[];
    }[];
    betaGroups: { id: string; name: string }[];
  } | null;
}

export interface PlannedRequest {
  method: 'POST';
  path: string;
  body: unknown;
  summary: string;
}

export interface SetupPlan {
  requests: PlannedRequest[];
  /** Steps waiting on something only a person can do. */
  blocked: string[];
  /** What exists but differs from config.ts; left alone. */
  differs: string[];
}

function ref(type: string, id: string) {
  return { data: { type, id } };
}

function capabilityBody(type: CapabilityType, bundleId: string) {
  const settings =
    type === 'APPLE_ID_AUTH'
      ? { settings: [{ key: 'APPLE_ID_AUTH_APP_CONSENT', options: [{ key: 'PRIMARY_APP_CONSENT' }] }] }
      : {};
  return {
    data: {
      type: 'bundleIdCapabilities',
      attributes: { capabilityType: type, ...settings },
      relationships: { bundleId: ref('bundleIds', bundleId) },
    },
  };
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((item) => b.includes(item));
}

export function planSetup(wanted: WantedStore, state: StoreState): SetupPlan {
  const requests: PlannedRequest[] = [];
  const blocked: string[] = [];
  const differs: string[] = [];

  for (const want of wanted.bundleIds) {
    const have = state.bundleIds.find((b) => b.identifier === want.identifier);
    if (have === undefined) {
      requests.push({
        method: 'POST',
        path: '/v1/bundleIds',
        body: {
          data: {
            type: 'bundleIds',
            attributes: { identifier: want.identifier, name: want.name, platform: 'IOS' },
          },
        },
        summary: `register bundle id ${want.identifier}`,
      });
      continue;
    }
    for (const type of want.capabilities) {
      if (have.capabilities.includes(type)) continue;
      requests.push({
        method: 'POST',
        path: '/v1/bundleIdCapabilities',
        body: capabilityBody(type, have.id),
        summary: `enable ${type} on ${want.identifier}`,
      });
    }
  }

  const { app } = state;
  if (app === null) {
    blocked.push(
      `Create the app record on App Store Connect's website (no API exists): Apps → + → New App, bundle id ${wanted.appBundleId}`,
    );
    return { requests, blocked, differs };
  }

  // The group that already sells our product wins, whatever it is called now; else the one by name.
  const group =
    app.subscriptionGroups.find((g) =>
      g.subscriptions.some((sub) => sub.productId === wanted.subscription.productId),
    ) ?? app.subscriptionGroups.find((g) => g.referenceName === wanted.subscriptionGroup.referenceName);
  if (group !== undefined && group.referenceName !== wanted.subscriptionGroup.referenceName) {
    differs.push(
      `subscription group reference name: store has "${group.referenceName}", config has "${wanted.subscriptionGroup.referenceName}"`,
    );
  }
  if (group === undefined) {
    requests.push({
      method: 'POST',
      path: '/v1/subscriptionGroups',
      body: {
        data: {
          type: 'subscriptionGroups',
          attributes: { referenceName: wanted.subscriptionGroup.referenceName },
          relationships: { app: ref('apps', app.id) },
        },
      },
      summary: `create subscription group ${wanted.subscriptionGroup.referenceName}`,
    });
  } else {
    for (const want of wanted.subscriptionGroup.localizations) {
      const have = group.localizations.find((l) => l.locale === want.locale);
      if (have === undefined) {
        requests.push({
          method: 'POST',
          path: '/v1/subscriptionGroupLocalizations',
          body: {
            data: {
              type: 'subscriptionGroupLocalizations',
              attributes: { locale: want.locale, name: want.name },
              relationships: { subscriptionGroup: ref('subscriptionGroups', group.id) },
            },
          },
          summary: `name the subscription group in ${want.locale}`,
        });
      } else if (have.name !== want.name) {
        differs.push(
          `subscription group name (${want.locale}): store has "${have.name}", config has "${want.name}"`,
        );
      }
    }
    planSubscription(wanted, app, group, { requests, differs });
  }

  if (!app.betaGroups.some((g) => g.name === wanted.betaGroup.name)) {
    requests.push({
      method: 'POST',
      path: '/v1/betaGroups',
      body: {
        data: {
          type: 'betaGroups',
          attributes: { name: wanted.betaGroup.name, isInternalGroup: true, hasAccessToAllBuilds: true },
          relationships: { app: ref('apps', app.id) },
        },
      },
      summary: `create the internal TestFlight group ${wanted.betaGroup.name}`,
    });
  }

  return { requests, blocked, differs };
}

function planSubscription(
  wanted: WantedStore,
  app: NonNullable<StoreState['app']>,
  group: NonNullable<StoreState['app']>['subscriptionGroups'][number],
  out: Pick<SetupPlan, 'requests' | 'differs'>,
): void {
  const want = wanted.subscription;
  // A product id is unique across the app: look in every group, so a renamed group never gets a second one.
  const sub = app.subscriptionGroups
    .flatMap((g) => g.subscriptions)
    .find((s) => s.productId === want.productId);
  if (sub === undefined) {
    out.requests.push({
      method: 'POST',
      path: '/v1/subscriptions',
      body: {
        data: {
          type: 'subscriptions',
          attributes: {
            name: want.referenceName,
            productId: want.productId,
            subscriptionPeriod: want.period,
            familySharable: want.familySharable,
            groupLevel: want.groupLevel,
          },
          relationships: { group: ref('subscriptionGroups', group.id) },
        },
      },
      summary: `create subscription ${want.productId}`,
    });
    return;
  }
  if (sub.period !== want.period) {
    out.differs.push(`subscription period: store has ${sub.period}, config has ${want.period}`);
  }
  for (const loc of want.localizations) {
    const have = sub.localizations.find((l) => l.locale === loc.locale);
    if (have === undefined) {
      out.requests.push({
        method: 'POST',
        path: '/v1/subscriptionLocalizations',
        body: {
          data: {
            type: 'subscriptionLocalizations',
            attributes: { locale: loc.locale, name: loc.name, description: loc.description },
            relationships: { subscription: ref('subscriptions', sub.id) },
          },
        },
        summary: `name and describe the subscription in ${loc.locale}`,
      });
    } else {
      if (have.name !== loc.name) {
        out.differs.push(`subscription name (${loc.locale}): store has "${have.name}"`);
      }
      if (have.description !== loc.description) {
        out.differs.push(`subscription description (${loc.locale}): store has "${have.description}"`);
      }
    }
  }
  if (sub.territories === null) {
    out.requests.push({
      method: 'POST',
      path: '/v1/subscriptionAvailabilities',
      body: {
        data: {
          type: 'subscriptionAvailabilities',
          attributes: { availableInNewTerritories: false },
          relationships: {
            subscription: ref('subscriptions', sub.id),
            availableTerritories: { data: want.territories.map((id) => ({ type: 'territories', id })) },
          },
        },
      },
      summary: `make the subscription available in ${want.territories.join(', ')} only`,
    });
  } else if (!sameSet(sub.territories, want.territories)) {
    out.differs.push(
      `subscription territories: store has ${sub.territories.join(', ')}, config has ${want.territories.join(', ')}`,
    );
  }
}
