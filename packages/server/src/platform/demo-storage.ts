/**
 * Removes an owner's stored originals (statement files, photos) from the private `originals`
 * bucket: the demo reset, Start over, account deletion and the reset script. Plain fetch against the
 * Storage REST API with the project's secret key (Node and Deno). Paths always start with the owner
 * id; nothing outside that prefix is deleted. Storage answers a listing in pages and takes a bounded
 * number of paths per delete, so both are done in steps of PAGE.
 *
 * The scheduled clean-up of stored files nothing owns (storage-sweep.ts, D-119) also lists the owner
 * folders at the bucket's root and an owner's objects with when each was stored, and removes exact
 * paths of one owner (removeOwnerPaths), never a whole folder by prefix.
 */
import { isOwnerPath } from '../db.ts';
import { isUuid } from './validate.ts';

export interface StorageConfig {
  url: string;
  secretKey: string;
  bucket?: string;
}

interface ListedObject {
  name: string;
  id: string | null;
  created_at?: unknown;
  updated_at?: unknown;
}

/** An object under an owner's folder, and when it was stored (null when Storage gave no usable time). */
export interface StoredObject {
  path: string;
  storedAt: Date | null;
}

/** A call's options: `signal` cancels every request it makes (a step's deadline). */
export interface StorageCallOptions {
  signal?: AbortSignal;
  /**
   * Full listing pages of one folder before it gives up (default MAX_PAGES). Tests of that stop pass
   * a few, so they need not page through a million entries.
   */
  maxPages?: number;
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

/** Entries per listing call and paths per delete call: the most Storage returns or accepts at once. */
const PAGE = 1000;
/** Pages of one folder before giving up: a million entries, far beyond any owner's files. */
const MAX_PAGES = 1000;

/** The bucket's listing endpoint (POST) or its objects endpoint (DELETE). */
function bucketUrl(config: StorageConfig, route: 'list' | 'objects'): string {
  const base = `${config.url.replace(/\/+$/u, '')}/storage/v1/object`;
  const bucket = config.bucket ?? 'originals';
  return route === 'list' ? `${base}/list/${bucket}` : `${base}/${bucket}`;
}

/** One page of the entries directly under `prefix`, and whether it was full (more may follow). */
async function listPage(
  config: StorageConfig,
  prefix: string,
  offset: number,
  opts: StorageCallOptions,
): Promise<{ entries: ListedObject[]; full: boolean }> {
  const res = await fetch(bucketUrl(config, 'list'), {
    method: 'POST',
    headers: headers(config),
    body: JSON.stringify({ prefix, limit: PAGE, offset }),
    signal: opts.signal,
  });
  if (!res.ok) throw new Error(`storage list failed: ${res.status}`);
  const body: unknown = await res.json();
  if (!Array.isArray(body)) return { entries: [], full: false };
  return { entries: body.filter((x) => isListed(x)), full: body.length >= PAGE };
}

/** Every entry directly under `prefix`, page after page until one comes back short. */
async function list(
  config: StorageConfig,
  prefix: string,
  opts: StorageCallOptions,
): Promise<ListedObject[]> {
  const entries: ListedObject[] = [];
  const maxPages = opts.maxPages ?? MAX_PAGES;
  for (let page = 0; page < maxPages; page += 1) {
    // oxlint-disable-next-line no-await-in-loop -- the next page is asked for only when this one was full
    const { entries: found, full } = await listPage(config, prefix, page * PAGE, opts);
    entries.push(...found);
    if (!full) return entries;
  }
  throw new Error(`storage list: more than ${maxPages} pages under one folder`);
}

/**
 * The owner's folder, `<userId>/`. Paths hold the id in lower case (Postgres's text form of a uuid,
 * as `ctx.userId` carries it). Storage lists a folder in any case but deletes exact names, so an id
 * in capitals would list every file and delete none: it is lowered first.
 */
function ownerFolder(userId: string, caller: string): string {
  if (!isUuid(userId)) throw new RangeError(`${caller}: invalid user id`);
  return `${userId.toLowerCase()}/`;
}

/** A time Storage sent (ISO text), or null when it is missing or not a time. */
function parseTime(value: unknown): Date | null {
  if (typeof value !== 'string') return null;
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? null : at;
}

/**
 * When an object was stored: its creation, or its last update when that is later. No usable
 * creation time is null, which the clean-up reads as too young to touch.
 */
function storedAt(entry: ListedObject): Date | null {
  const created = parseTime(entry.created_at);
  if (created === null) return null;
  const updated = parseTime(entry.updated_at);
  return updated !== null && updated > created ? updated : created;
}

/** Every object under `prefix`, depth first (folders have a null id), with when it was stored. */
async function walk(
  config: StorageConfig,
  prefix: string,
  opts: StorageCallOptions,
  depth = 0,
): Promise<StoredObject[]> {
  if (depth > 6) return [];
  const entries = await list(config, prefix, opts);
  const nested = await Promise.all(
    entries.map(async (e) =>
      e.id === null
        ? walk(config, `${prefix}${e.name}/`, opts, depth + 1)
        : [{ path: `${prefix}${e.name}`, storedAt: storedAt(e) }],
    ),
  );
  return nested.flat();
}

/** How many objects are stored under `<userId>/` (a dry run's count; no names leave this module). */
export async function countOwnerObjects(
  config: StorageConfig,
  userId: string,
  opts: StorageCallOptions = {},
): Promise<number> {
  const objects = await walk(config, ownerFolder(userId, 'countOwnerObjects'), opts);
  return objects.length;
}

/**
 * The names of the folders at the bucket's root, `<userId>` for every owner with stored files, in
 * Storage's order (by name). A file stored at the root is not a folder and is left out.
 */
export async function listRootFolders(
  config: StorageConfig,
  opts: StorageCallOptions = {},
): Promise<string[]> {
  const entries = await list(config, '', opts);
  return entries.filter((e) => e.id === null).map((e) => e.name);
}

/** Every object under `<userId>/`, with when it was stored. */
export async function listOwnerObjects(
  config: StorageConfig,
  userId: string,
  opts: StorageCallOptions = {},
): Promise<StoredObject[]> {
  return walk(config, ownerFolder(userId, 'listOwnerObjects'), opts);
}

/**
 * Deletes these exact names, PAGE per call, one call after another. Returns how many Storage says it
 * removed (it answers with the objects it deleted). A failed call throws with the earlier batches
 * already gone.
 */
async function deletePaths(
  config: StorageConfig,
  paths: readonly string[],
  opts: StorageCallOptions,
): Promise<number> {
  let removed = 0;
  for (let start = 0; start < paths.length; start += PAGE) {
    // oxlint-disable-next-line no-await-in-loop -- one delete at a time keeps the load on Storage flat
    const res = await fetch(bucketUrl(config, 'objects'), {
      method: 'DELETE',
      headers: headers(config),
      body: JSON.stringify({ prefixes: paths.slice(start, start + PAGE) }),
      signal: opts.signal,
    });
    if (!res.ok) throw new Error(`storage delete failed: ${res.status}`);
    // oxlint-disable-next-line no-await-in-loop -- this batch's answer, before the next batch
    const deleted: unknown = await res.json();
    removed += Array.isArray(deleted) ? deleted.length : 0;
  }
  return removed;
}

/**
 * Deletes exactly these objects of one owner. Every path must lie inside `<userId>/` (the id in lower
 * case, as paths hold it): one that does not is refused before any call, so a bug upstream can never
 * reach another owner's files. Returns how many Storage says it removed (a path already gone is not
 * counted). A failed call throws with the earlier batches already gone; calling it again removes the
 * rest. `signal` cancels every request it makes.
 */
export async function removeOwnerPaths(
  config: StorageConfig,
  userId: string,
  paths: readonly string[],
  opts: StorageCallOptions = {},
): Promise<number> {
  const owner = ownerFolder(userId, 'removeOwnerPaths').slice(0, -1);
  if (paths.some((path) => !isOwnerPath(path, owner))) {
    throw new RangeError('removeOwnerPaths: a path outside the owner’s folder');
  }
  return deletePaths(config, paths, opts);
}

/**
 * Deletes every object under `<userId>/`, PAGE paths per call, one call after another. Returns how
 * many Storage says it removed (it answers with the objects it deleted), which can be fewer than
 * were listed: a name listed in another case, or one already gone. A failed call throws with the
 * earlier batches already gone; running it again removes the rest. `signal` cancels every request
 * it makes (a step's deadline).
 */
export async function removeOwnerObjects(
  config: StorageConfig,
  userId: string,
  opts: StorageCallOptions = {},
): Promise<number> {
  const objects = await walk(config, ownerFolder(userId, 'removeOwnerObjects'), opts);
  return deletePaths(
    config,
    objects.map((o) => o.path),
    opts,
  );
}
