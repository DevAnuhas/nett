/**
 * Removes a demo owner's stored originals (statement files, photos) from the private `originals`
 * bucket before a reset, so nightly re-imports do not pile up objects. Plain fetch against the
 * Storage REST API with the project's secret key (Node and Deno). Paths always start with the
 * owner id; nothing outside that prefix is listed or deleted.
 */
import { isUuid } from './validate.ts';

export interface StorageConfig {
  url: string;
  secretKey: string;
  bucket?: string;
}

interface ListedObject {
  name: string;
  id: string | null;
}

function headers(config: StorageConfig): Record<string, string> {
  return {
    apikey: config.secretKey,
    authorization: `Bearer ${config.secretKey}`,
    'content-type': 'application/json',
  };
}

function isListed(value: unknown): value is ListedObject {
  return typeof value === 'object' && value !== null && typeof Reflect.get(value, 'name') === 'string';
}

async function list(config: StorageConfig, prefix: string): Promise<ListedObject[]> {
  const base = `${config.url.replace(/\/+$/u, '')}/storage/v1`;
  const res = await fetch(`${base}/object/list/${config.bucket ?? 'originals'}`, {
    method: 'POST',
    headers: headers(config),
    body: JSON.stringify({ prefix, limit: 1000, offset: 0 }),
  });
  if (!res.ok) throw new Error(`storage list failed: ${res.status}`);
  const body: unknown = await res.json();
  return Array.isArray(body) ? body.filter((x) => isListed(x)) : [];
}

/** Every object path under `<userId>/`, depth first (folders have a null id). */
async function walk(config: StorageConfig, prefix: string, depth = 0): Promise<string[]> {
  if (depth > 6) return [];
  const entries = await list(config, prefix);
  const nested = await Promise.all(
    entries.map(async (e) =>
      e.id === null ? walk(config, `${prefix}${e.name}/`, depth + 1) : [`${prefix}${e.name}`],
    ),
  );
  return nested.flat();
}

/** How many objects are stored under `<userId>/` (a dry run's count; no names leave this module). */
export async function countOwnerObjects(config: StorageConfig, userId: string): Promise<number> {
  if (!isUuid(userId)) throw new RangeError('countOwnerObjects: invalid user id');
  const paths = await walk(config, `${userId}/`);
  return paths.length;
}

/** Deletes every object under `<userId>/`. Returns how many were removed. */
export async function removeOwnerObjects(config: StorageConfig, userId: string): Promise<number> {
  if (!isUuid(userId)) throw new RangeError('removeOwnerObjects: invalid user id');
  const paths = await walk(config, `${userId}/`);
  if (paths.length === 0) return 0;
  const base = `${config.url.replace(/\/+$/u, '')}/storage/v1`;
  const res = await fetch(`${base}/object/${config.bucket ?? 'originals'}`, {
    method: 'DELETE',
    headers: headers(config),
    body: JSON.stringify({ prefixes: paths }),
  });
  if (!res.ok) throw new Error(`storage delete failed: ${res.status}`);
  return paths.length;
}
