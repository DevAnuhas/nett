/**
 * Nett service worker (hand-written; no build step).
 *
 * - Online, the worker answers no request: pages, build assets, icons, everything load straight from
 *   the browser and its HTTP cache. A response relayed through the worker dies when the browser stops
 *   the worker mid-relay: a page that never finishes loading (D-062), or a build chunk that never
 *   arrives, so the page never hydrates (D-112). Build assets are served `immutable`, so the HTTP
 *   cache already keeps them without the worker.
 * - Offline (navigator.onLine false), a page load gets the saved /offline page, and its build assets
 *   and the icons come from the worker's cache, so the offline page is styled and its Reload button
 *   works. Install saves that snapshot: the page, every build asset its HTML names, and the icons.
 *   The cache holds that one snapshot and nothing more (no copy of every deploy's chunks).
 * - Nothing else is cached. Pages and data are financial records and must not linger on disk.
 * - Push: shows the notification the server sent (the platform builder owns sending); a click
 *   focuses an open Nett window or opens one, always on a same-origin path.
 *
 * Types: the web app's TypeScript lib is DOM, which has no service-worker globals, so the few
 * worker APIs used here are described with JSDoc typedefs below.
 */

/**
 * @typedef {{ waitUntil: (promise: Promise<unknown>) => void }} ExtendableEventLike
 * @typedef {ExtendableEventLike & { request: Request, respondWith: (response: Promise<Response>) => void }} FetchEventLike
 * @typedef {{ json: () => unknown, text: () => string }} PushMessageDataLike
 * @typedef {ExtendableEventLike & { data: PushMessageDataLike | null }} PushEventLike
 * @typedef {{ close: () => void, data: unknown }} NotificationLike
 * @typedef {ExtendableEventLike & { notification: NotificationLike }} NotificationEventLike
 * @typedef {{ url: string, focus: () => Promise<unknown>, navigate: (url: string) => Promise<unknown> }} WindowClientLike
 * @typedef {{
 *   matchAll: (options: { type: 'window', includeUncontrolled: boolean }) => Promise<WindowClientLike[]>,
 *   openWindow: (url: string) => Promise<unknown>,
 *   claim: () => Promise<void>,
 * }} ClientsLike
 * @typedef {{ showNotification: (title: string, options: NotificationOptions & { badge?: string }) => Promise<void> }} RegistrationLike
 * @typedef {{
 *   addEventListener: ((type: 'install' | 'activate', listener: (event: ExtendableEventLike) => void) => void)
 *     & ((type: 'fetch', listener: (event: FetchEventLike) => void) => void)
 *     & ((type: 'push', listener: (event: PushEventLike) => void) => void)
 *     & ((type: 'notificationclick', listener: (event: NotificationEventLike) => void) => void),
 *   skipWaiting: () => Promise<void>,
 *   clients: ClientsLike,
 *   registration: RegistrationLike,
 *   location: { origin: string },
 *   navigator: { onLine: boolean },
 * }} WorkerScope
 */

// Helpers with no worker state.
/** A hashed build asset: its URL changes whenever its content does. @param {URL} url */
const isBuildAsset = (url) => url.pathname.startsWith('/_next/static/');

/** What the offline snapshot can hold besides the page itself. @param {URL} url */
const isSnapshotAsset = (url) => isBuildAsset(url) || url.pathname.startsWith('/icons/');

/**
 * A /_next/static URL in a page's HTML: in an attribute (src, href) or in the inline RSC payload,
 * where it sits in an escaped string (\"/_next/static/…\"). It must follow a quote, an equals sign, a
 * bracket or a space, so a path that only contains /_next/static/ further in is not one. The group
 * `url` holds it, with its origin when it has one. (No lookbehind: older Safari cannot parse it, and
 * a syntax error here would stop the whole worker from installing.)
 */
const STATIC_URL_IN_HTML =
  /(?:^|["'=(\s])(?<url>(?:https?:)?(?:\/\/[^/"'\s<>\\]+)?\/_next\/static\/[^"'\s<>\\)]+)/gu;

/**
 * The build assets a page's HTML names (scripts, stylesheets, preloads and fonts, and the client
 * chunks its RSC payload lists), as same-origin paths with their query, each once. URLs of other
 * origins are skipped, and so are folders and paths that resolve outside /_next/static/.
 * @param {string} html
 * @param {string} origin
 * @returns {string[]}
 */
const offlineAssetUrls = (html, origin) => {
  /** @type {Set<string>} */
  const paths = new Set();
  for (const { groups } of html.matchAll(STATIC_URL_IN_HTML)) {
    // React writes & in an attribute as &amp;.
    const url = new URL((groups?.url ?? '').replaceAll('&amp;', '&'), origin);
    if (url.origin === origin && isBuildAsset(url) && !url.pathname.endsWith('/')) {
      paths.add(`${url.pathname}${url.search}`);
    }
  }
  return [...paths];
};

/**
 * Offline only: the saved copy, else the network (which fails offline, as it would without a worker).
 * @param {Request} request
 */
const savedOrNetwork = async (request) => (await caches.match(request)) ?? fetch(request);

/** Only same-origin absolute paths; anything else falls back to Home. @param {unknown} value */
const safePath = (value) => {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//')) return '/';
  return value;
};

/** @param {unknown} data @param {string} key */
const stringField = (data, key) => {
  if (typeof data !== 'object' || data === null) return null;
  const value = /** @type {unknown} */ (Reflect.get(data, key));
  return typeof value === 'string' ? value : null;
};

/** @param {PushEventLike} event */
const readPush = (event) => {
  const fallback = {
    title: 'Nett',
    body: 'Something in your ledger needs a look.',
    url: '/',
    tag: undefined,
  };
  if (event.data === null) return fallback;
  try {
    const data = event.data.json();
    return {
      title: stringField(data, 'title') ?? fallback.title,
      body: stringField(data, 'body') ?? fallback.body,
      url: safePath(stringField(data, 'url')),
      tag: stringField(data, 'tag') ?? undefined,
    };
  } catch {
    return { ...fallback, body: event.data.text() };
  }
};

(() => {
  // nett-sw-1 kept every deploy's chunks forever; activating nett-sw-2 deletes that cache (D-112).
  const VERSION = 'nett-sw-2';
  const SNAPSHOT_CACHE = `${VERSION}-offline`;
  const OFFLINE_URL = '/offline';
  // Notification icons. (/icon.svg is not here: the page asks for it with a hash query, so a saved
  // copy never matched, and the worker never served it.)
  const ICONS = ['/icons/icon-192.png', '/icons/badge-96.png'];

  /** @type {WorkerScope} */
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- globalThis is the ServiceWorkerGlobalScope at runtime; the DOM lib cannot say so
  const worker = /** @type {WorkerScope} */ (/** @type {unknown} */ (globalThis));

  /**
   * Saves the offline snapshot: the /offline page, every build asset its HTML names, and the icons.
   * All or nothing: a failure fails the install, and the registrar's update on the next page load
   * tries again. The page is loaded past the HTTP cache, so the assets it names are the live build's.
   * Saved responses that are not part of this snapshot are deleted, so the cache holds one snapshot.
   */
  const precache = async () => {
    const page = await fetch(OFFLINE_URL, { cache: 'no-cache' });
    // A redirected response cannot answer a page load (the browser refuses it).
    if (!page.ok || page.redirected) throw new Error(`no offline page to save (${page.status})`);
    const assets = [...ICONS, ...offlineAssetUrls(await page.clone().text(), worker.location.origin)];
    const cache = await caches.open(SNAPSHOT_CACHE);
    await cache.addAll(assets);
    await cache.put(OFFLINE_URL, page);
    const snapshot = new Set(
      [OFFLINE_URL, ...assets].map((path) => new URL(path, worker.location.origin).href),
    );
    const saved = await cache.keys();
    await Promise.all(
      saved.filter((request) => !snapshot.has(request.url)).map(async (request) => cache.delete(request)),
    );
    await worker.skipWaiting();
  };

  /** Deletes every other cache (nett-sw-1's ever-growing one among them) and takes over open pages. */
  const cleanUp = async () => {
    const names = await caches.keys();
    await Promise.all(
      names.filter((name) => name !== SNAPSHOT_CACHE).map(async (name) => caches.delete(name)),
    );
    await worker.clients.claim();
  };

  const offlinePage = async () => (await caches.match(OFFLINE_URL)) ?? Response.error();

  /** @param {string} path */
  const openOrFocus = async (path) => {
    const target = new URL(path, worker.location.origin).href;
    const windows = await worker.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const existing = windows.find((client) => new URL(client.url).origin === worker.location.origin);
    if (existing === undefined) {
      await worker.clients.openWindow(target);
      return;
    }
    await existing.focus();
    if (existing.url !== target) await existing.navigate(target);
  };

  worker.addEventListener('install', (event) => {
    event.waitUntil(precache());
  });

  worker.addEventListener('activate', (event) => {
    event.waitUntil(cleanUp());
  });

  worker.addEventListener('fetch', (event) => {
    // Online, every request goes straight to the browser: nothing is relayed (D-062, D-112).
    if (worker.navigator.onLine) return;
    const { request } = event;
    if (request.method !== 'GET') return;
    const url = new URL(request.url);
    if (url.origin !== worker.location.origin) return;
    if (request.mode === 'navigate') event.respondWith(offlinePage());
    else if (isSnapshotAsset(url)) event.respondWith(savedOrNetwork(request));
  });

  worker.addEventListener('push', (event) => {
    const push = readPush(event);
    event.waitUntil(
      worker.registration.showNotification(push.title, {
        body: push.body,
        tag: push.tag,
        icon: '/icons/icon-192.png',
        badge: '/icons/badge-96.png',
        data: { url: push.url },
      }),
    );
  });

  worker.addEventListener('notificationclick', (event) => {
    event.notification.close();
    event.waitUntil(openOrFocus(safePath(stringField(event.notification.data, 'url'))));
  });
})();
