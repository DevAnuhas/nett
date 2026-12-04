/**
 * Removes an owner's stored originals (statement files, photos) from the private `originals`
 * bucket: the demo reset, Start over and the reset script. Plain fetch against the Storage REST API
 * with the project's secret key (Node and Deno). Paths always start with the owner id; nothing
 * outside that prefix is listed or deleted. Storage answers a listing in pages and takes a bounded
 * number of paths per delete, so both are done in steps of PAGE.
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

/** A call's options: `signal` cancels every request it makes (a step's deadline). */
export interface StorageCallOptions {
  signal?: AbortSignal;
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
  for (let page = 0; page < MAX_PAGES; page += 1) {
    // oxlint-disable-next-line no-await-in-loop -- the next page is asked for only when this one was full
    const { entries: found, full } = await listPage(config, prefix, page * PAGE, opts);
    entries.push(...found);
    if (!full) return entries;
  }
  throw new Error(`storage list: more than ${MAX_PAGES} pages under one folder`);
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

/** Every object path under `<userId>/`, depth first (folders have a null id). */
async function walk(
  config: StorageConfig,
  prefix: string,
  opts: StorageCallOptions,
  depth = 0,
): Promise<string[]> {
  if (depth > 6) return [];
  const entries = await list(config, prefix, opts);
  const nested = await Promise.all(
    entries.map(async (e) =>
      e.id === null ? walk(config, `${prefix}${e.name}/`, opts, depth + 1) : [`${prefix}${e.name}`],
    ),
  );
  return nested.flat();
}

/** How many objects are stored under `<userId>/` (a dry run's count; no names leave this module). */
export async function countOwnerObjects(config: StorageConfig, userId: string): Promise<number> {
  const paths = await walk(config, ownerFolder(userId, 'countOwnerObjects'), {});
  return paths.length;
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
  const paths = await walk(config, ownerFolder(userId, 'removeOwnerObjects'), opts);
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
