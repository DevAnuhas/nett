/**
 * Loads public/sw.js the way a browser does (its source text, evaluated as a classic script) into
 * happy-dom, with the worker globals it uses stubbed. Shared by the worker's tests (sw.test.ts,
 * sw-offline-assets.test.ts). Each test file restores what it changed in afterEach (`unloadWorker`).
 */
import { vi } from 'vitest';
import swSource from '../public/sw.js?raw';

/** The origin happy-dom starts on; the worker's own URL is set on it, and put back afterwards. */
export const ORIGIN = 'http://localhost:3000';

/** The worker's pure helpers, reached by name (see `loadWorker`). */
export interface WorkerHelpers {
  offlineAssets: (page: { html: string; linkHeader: string | null; pageUrl: string }) => string[];
  workerVersion: (scriptUrl: string) => string;
  cacheNameFor: (version: string) => string;
  staleCaches: (keys: readonly string[], keep: readonly string[]) => string[];
}
const HELPER_NAMES = ['offlineAssets', 'workerVersion', 'cacheNameFor', 'staleCaches'] as const;
const HELPERS_GLOBAL = '__nettWorkerHelpers';

interface WorkerLike {
  scriptURL: string;
}

export interface Harness {
  listeners: Map<string, unknown>;
  /** Everything the worker did to its caches and its lifecycle, in order. */
  log: string[];
  caches: FakeCaches;
  registration: { installing: WorkerLike | null; waiting: WorkerLike | null };
  shown: { title: string; options: { body?: string; data?: { url?: string } } }[];
  opened: string[];
  navigated: string[];
  windows: { url: string; focus: () => Promise<void>; navigate: (url: string) => Promise<void> }[];
  helpers: WorkerHelpers;
}

/** A cache key the way the Cache API compares requests: the absolute URL without its fragment. */
export function cacheKey(request: string | URL | { url: string }): string {
  const raw = typeof request === 'string' || request instanceof URL ? request : request.url;
  const url = new URL(raw, ORIGIN);
  url.hash = '';
  return url.href;
}

function shortKey(key: string): string {
  const url = new URL(key);
  return url.origin === ORIGIN ? `${url.pathname}${url.search}` : url.href;
}

/** One named cache. addAll fetches every request first and stores all or none, like the browser's. */
export interface FakeCache {
  entries: Map<string, Response>;
  match: (request: string | URL | { url: string }) => Promise<Response | undefined>;
  put: (request: string | URL | { url: string }, response: Response) => Promise<void>;
  addAll: (requests: readonly string[]) => Promise<void>;
}

function fakeCache(name: string, log: string[]): FakeCache {
  const entries = new Map<string, Response>();
  return {
    entries,
    match: async (request) => entries.get(cacheKey(request))?.clone(),
    put: async (request, response) => {
      const key = cacheKey(request);
      log.push(`put ${name} ${shortKey(key)}`);
      entries.set(key, response);
    },
    addAll: async (requests) => {
      const keys = requests.map((request) => cacheKey(request));
      if (new Set(keys).size !== keys.length) {
        throw new DOMException('addAll was given the same request twice', 'InvalidStateError');
      }
      const responses = await Promise.all(
        keys.map(async (key) => {
          const response = await fetch(key);
          if (!response.ok) throw new TypeError(`addAll: ${shortKey(key)} answered ${response.status}`);
          return response;
        }),
      );
      log.push(`addAll ${name} ${keys.map((key) => shortKey(key)).join(' ')}`);
      for (const [index, key] of keys.entries()) entries.set(key, responses[index] ?? Response.error());
    },
  };
}

/** CacheStorage over named FakeCaches. `onKeys` runs while keys() is answering (to stage a race). */
export interface FakeCaches {
  stores: Map<string, FakeCache>;
  onKeys: (() => void) | null;
  open: (name: string) => Promise<FakeCache>;
  keys: () => Promise<string[]>;
  delete: (name: string) => Promise<boolean>;
  match: (
    request: string | URL | { url: string },
    options?: { cacheName?: string },
  ) => Promise<Response | undefined>;
}

function fakeCaches(log: string[]): FakeCaches {
  const stores = new Map<string, FakeCache>();
  const storage: FakeCaches = {
    stores,
    onKeys: null,
    open: async (name) => {
      const existing = stores.get(name);
      if (existing !== undefined) return existing;
      const created = fakeCache(name, log);
      stores.set(name, created);
      return created;
    },
    keys: async () => {
      const keys = [...stores.keys()];
      storage.onKeys?.();
      return keys;
    },
    delete: async (name) => {
      log.push(`delete ${name}`);
      return stores.delete(name);
    },
    match: async (request, options) => {
      if (options?.cacheName !== undefined) return stores.get(options.cacheName)?.match(request);
      // CacheStorage.match searches the caches in the order they were made.
      const hits = await Promise.all([...stores.values()].map(async (cache) => cache.match(request)));
      return hits.find((hit) => hit !== undefined);
    },
  };
  return storage;
}

/** Seeds a cache with entries, as an earlier worker (or an earlier attempt) left it. */
export async function seedCache(
  caches: FakeCaches,
  name: string,
  paths: readonly string[] = [],
): Promise<void> {
  const cache = await caches.open(name);
  for (const path of paths) cache.entries.set(cacheKey(path), new Response(`seeded ${path}`));
}

/** Seeds several empty caches, as earlier workers left them. */
export async function seedCaches(caches: FakeCaches, names: readonly string[]): Promise<void> {
  await Promise.all(names.map(async (name) => seedCache(caches, name)));
}

/**
 * Evaluates public/sw.js with its globals stubbed, as the worker for `/sw.js?v=<version>` (plain
 * /sw.js when version is null). One line is appended to the evaluated text to hand the worker's pure
 * helpers to the test by name; the worker itself carries no test hooks.
 */
export function loadWorker(options: { version?: string | null } = {}): Harness {
  const version = options.version === undefined ? 'build-1' : options.version;
  const log: string[] = [];
  const caches = fakeCaches(log);
  const h: Omit<Harness, 'helpers'> = {
    listeners: new Map(),
    log,
    caches,
    registration: { installing: null, waiting: null },
    shown: [],
    opened: [],
    navigated: [],
    windows: [],
  };
  setWorkerUrl(version === null ? `${ORIGIN}/sw.js` : `${ORIGIN}/sw.js?v=${version}`);
  vi.spyOn(globalThis, 'addEventListener').mockImplementation((type: string, listener: unknown) => {
    h.listeners.set(type, listener);
  });
  vi.stubGlobal('caches', caches);
  vi.stubGlobal('skipWaiting', async () => {
    log.push('skipWaiting');
  });
  vi.stubGlobal('registration', {
    get installing() {
      return h.registration.installing;
    },
    get waiting() {
      return h.registration.waiting;
    },
    showNotification: async (title: string, shownOptions: Harness['shown'][number]['options']) => {
      h.shown.push({ title, options: shownOptions });
    },
  });
  vi.stubGlobal('clients', {
    matchAll: async () => h.windows,
    openWindow: async (url: string) => {
      h.opened.push(url);
    },
    claim: async () => {
      log.push('claim');
    },
  });
  const script = document.createElement('script');
  script.textContent = `${swSource}\n;globalThis.${HELPERS_GLOBAL} = { ${HELPER_NAMES.join(', ')} };\n`;
  document.head.append(script);
  script.remove();
  const helpers: unknown = Reflect.get(globalThis, HELPERS_GLOBAL);
  Reflect.deleteProperty(globalThis, HELPERS_GLOBAL);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the object the appended line built from exactly these names
  return { ...h, helpers: helpers as WorkerHelpers };
}

function setWorkerUrl(url: string): void {
  const happyDom: unknown = Reflect.get(globalThis, 'happyDOM');
  const setUrl: unknown =
    typeof happyDom === 'object' && happyDom !== null ? Reflect.get(happyDom, 'setURL') : null;
  if (typeof setUrl !== 'function') throw new TypeError('the worker tests need happy-dom (happyDOM.setURL)');
  Reflect.apply(setUrl, happyDom, [url]);
}

/** Puts back everything loadWorker changed. Call in afterEach. */
export function unloadWorker(): void {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  setWorkerUrl(`${ORIGIN}/`);
}

/** Dispatches an event the worker listens for and waits for everything it handed to waitUntil. */
export async function dispatch(h: Harness, type: string, event: Record<string, unknown>): Promise<void> {
  const pending: Promise<unknown>[] = [];
  const listener = h.listeners.get(type);
  if (typeof listener !== 'function') throw new TypeError(`no ${type} listener`);
  Reflect.apply(listener, globalThis, [
    {
      ...event,
      waitUntil: (promise: Promise<unknown>) => {
        pending.push(promise);
      },
    },
  ]);
  await Promise.all(pending);
}

/** Answers fetches from a table of path (with query) → response factory; anything else is a 404. Records each request. */
export function stubFetch(routes: Record<string, () => Response>): {
  requests: { path: string; cache?: string }[];
} {
  const record: { requests: { path: string; cache?: string }[] } = { requests: [] };
  vi.stubGlobal('fetch', async (input: string | URL | { url: string }, init?: RequestInit) => {
    const key = cacheKey(input);
    const path = shortKey(key);
    record.requests.push(init?.cache === undefined ? { path } : { path, cache: init.cache });
    const route = routes[path];
    return route === undefined ? new Response('not found', { status: 404 }) : route();
  });
  return record;
}
