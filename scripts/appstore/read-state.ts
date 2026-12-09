/**
 * Reads what App Store Connect has for Nett (plan.ts's `StoreState`), and the next build number.
 * Read-only. JSON:API: related records arrive in `included`, matched by type and id.
 */
import { AscError } from './asc-client.ts';
import type { AscClient, JsonApiDocument } from './asc-client.ts';
import type { WantedStore } from './config.ts';
import type { StoreState, SubscriptionState } from './plan.ts';

interface Resource {
  id: string;
  type?: string;
  attributes?: Record<string, unknown>;
  relationships?: Record<
    string,
    { data?: { type: string; id: string }[] | { type: string; id: string } | null }
  >;
}

function isResource(value: unknown): value is Resource {
  return typeof value === 'object' && value !== null && 'id' in value && typeof value.id === 'string';
}

function resources(value: unknown): Resource[] {
  return Array.isArray(value) ? value.filter((item) => isResource(item)) : [];
}

function text(resource: Resource | undefined, name: string): string {
  const value = resource?.attributes?.[name];
  return typeof value === 'string' ? value : '';
}

function related(resource: Resource, name: string): { type: string; id: string }[] {
  const data = resource.relationships?.[name]?.data;
  if (data === undefined || data === null) return [];
  return Array.isArray(data) ? data : [data];
}

function includedOf(doc: JsonApiDocument) {
  const all = resources(doc.included);
  return (type: string, id: string) => all.find((r) => r.type === type && r.id === id);
}

/** A sub-resource App Store Connect has not made yet answers 404 (or data null): that is "none". */
async function optional(read: () => Promise<JsonApiDocument>): Promise<JsonApiDocument | null> {
  try {
    const doc = await read();
    return doc.data === null || doc.data === undefined ? null : doc;
  } catch (error) {
    if (error instanceof AscError && error.status === 404) return null;
    throw error;
  }
}

async function readSubscription(
  client: AscClient,
  id: string,
  base: Resource | undefined,
): Promise<SubscriptionState> {
  const localizationDoc = await client.get(`/v1/subscriptions/${id}/subscriptionLocalizations`);
  const localizations = resources(localizationDoc.data).map((l) => ({
    locale: text(l, 'locale'),
    name: text(l, 'name'),
    description: text(l, 'description'),
  }));
  const availability = await optional(async () =>
    client.get(`/v1/subscriptions/${id}/subscriptionAvailability`),
  );
  const availabilityId = resources([availability?.data])[0]?.id;
  const territoryDoc =
    availabilityId === undefined
      ? null
      : await client.get(`/v1/subscriptionAvailabilities/${availabilityId}/availableTerritories`, {
          limit: '200',
        });
  const territories = territoryDoc === null ? null : resources(territoryDoc.data).map((t) => t.id);
  return {
    id,
    productId: text(base, 'productId'),
    period: text(base, 'subscriptionPeriod'),
    localizations,
    territories,
  };
}

export async function readStoreState(client: AscClient, wanted: WantedStore): Promise<StoreState> {
  const identifiers = wanted.bundleIds.map((b) => b.identifier);
  const bundleDoc = await client.get('/v1/bundleIds', {
    'filter[identifier]': identifiers.join(','),
    include: 'bundleIdCapabilities',
    limit: '200',
  });
  const capability = includedOf(bundleDoc);
  const bundleIds = resources(bundleDoc.data)
    // The filter may also match longer identifiers; keep exact ones only.
    .filter((b) => identifiers.includes(text(b, 'identifier')))
    .map((b) => ({
      id: b.id,
      identifier: text(b, 'identifier'),
      capabilities: related(b, 'bundleIdCapabilities').map((c) =>
        text(capability(c.type, c.id), 'capabilityType'),
      ),
    }));

  const appId = await readAppId(client, wanted.appBundleId);
  if (appId === null) return { bundleIds, app: null };

  const groupsDoc = await client.get(`/v1/apps/${appId}/subscriptionGroups`, {
    include: 'subscriptionGroupLocalizations,subscriptions',
    limit: '50',
  });
  const included = includedOf(groupsDoc);
  const subscriptionGroups = [];
  for (const group of resources(groupsDoc.data)) {
    const subscriptions = [];
    for (const s of related(group, 'subscriptions')) {
      // oxlint-disable-next-line no-await-in-loop -- a handful of subscriptions, read one by one
      subscriptions.push(await readSubscription(client, s.id, included(s.type, s.id)));
    }
    subscriptionGroups.push({
      id: group.id,
      referenceName: text(group, 'referenceName'),
      localizations: related(group, 'subscriptionGroupLocalizations').map((l) => {
        const loc = included(l.type, l.id);
        return { locale: text(loc, 'locale'), name: text(loc, 'name') };
      }),
      subscriptions,
    });
  }
  const betaDoc = await client.get(`/v1/apps/${appId}/betaGroups`, { limit: '200' });
  const betaGroups = resources(betaDoc.data).map((g) => ({
    id: g.id,
    name: text(g, 'name'),
  }));
  return { bundleIds, app: { id: appId, subscriptionGroups, betaGroups } };
}

/** One more than the highest whole-number build App Store Connect has; 1 for the first. */
export function nextBuildNumber(versions: readonly string[]): number {
  const numbers = versions.filter((v) => /^\d+$/u.test(v)).map(Number);
  return numbers.length === 0 ? 1 : Math.max(...numbers) + 1;
}

/** The id of the app record for a bundle id, or null before it exists. */
export async function readAppId(client: AscClient, bundleId: string): Promise<string | null> {
  const apps = await client.get('/v1/apps', { 'filter[bundleId]': bundleId });
  // Keep exact matches only: the filter is not documented as exact.
  return resources(apps.data).find((app) => text(app, 'bundleId') === bundleId)?.id ?? null;
}

/** The build numbers of the app's latest 200 uploads. */
export async function readBuildVersions(client: AscClient, appId: string): Promise<string[]> {
  const builds = await client.get('/v1/builds', {
    'filter[app]': appId,
    'fields[builds]': 'version',
    sort: '-uploadedDate',
    limit: '200',
  });
  return resources(builds.data).map((b) => text(b, 'version'));
}
