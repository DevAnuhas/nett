/**
 * nett service worker (hand-written; no build step).
 *
 * - Pages load straight from the network: the worker never relays one. A page streams in for seconds
 *   while its data loads, and a stream relayed through the worker dies when the browser stops the
 *   worker, leaving a half-drawn page that never finishes loading (D-062). Only when the device is
 *   offline does the worker answer a page load, with the cached /offline page.
 * - Hashed build assets (/_next/static) and icons are cache-first: they never change.
 * - Nothing else is cached. Pages and data are financial records and must not linger on disk.
 * - Push: shows the notification the server sent (the platform builder owns sending); a click
 *   focuses an open nett window or opens one, always on a same-origin path.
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

// Pure helpers (no worker state).
/** @param {URL} url */
const isCacheFirst = (url) => url.pathname.startsWith('/_next/static/') || url.pathname.startsWith('/icons/');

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
    title: 'nett',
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
  const VERSION = 'nett-sw-1';
  const STATIC_CACHE = `${VERSION}-static`;
  const OFFLINE_URL = '/offline';
  const PRECACHE = [OFFLINE_URL, '/icons/icon-192.png', '/icons/badge-96.png', '/icon.svg'];

  /** @type {WorkerScope} */
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- globalThis is the ServiceWorkerGlobalScope at runtime; the DOM lib cannot say so
  const worker = /** @type {WorkerScope} */ (/** @type {unknown} */ (globalThis));

  const precache = async () => {
    const cache = await caches.open(STATIC_CACHE);
    await cache.addAll(PRECACHE);
    await worker.skipWaiting();
  };

  const cleanUp = async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => !key.startsWith(VERSION)).map(async (key) => caches.delete(key)));
    await worker.clients.claim();
  };

  const offlinePage = async () => (await caches.match(OFFLINE_URL)) ?? Response.error();

  /** @param {Request} request */
  const cacheFirst = async (request) => {
    const cached = await caches.match(request);
    if (cached !== undefined) return cached;
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(STATIC_CACHE);
      await cache.put(request, response.clone());
    }
    return response;
  };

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
    const { request } = event;
    if (request.method !== 'GET') return;
    const url = new URL(request.url);
    if (url.origin !== worker.location.origin) return;
    if (request.mode === 'navigate') {
      if (!worker.navigator.onLine) event.respondWith(offlinePage());
      return;
    }
    if (isCacheFirst(url)) event.respondWith(cacheFirst(request));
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
