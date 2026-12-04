/**
 * nett service worker (hand-written; no build step).
 *
 * - Pages load straight from the network: the worker never relays one. A page streams in for seconds
 *   while its data loads, and a stream relayed through the worker dies when the browser stops the
 *   worker, leaving a half-drawn page that never finishes loading (D-062). Only when the device is
 *   offline does the worker answer a page load, with the cached /offline page.
 * - One worker and one cache per build (D-063). The page registers /sw.js?v=<build>, so a deploy
 *   installs a new worker. It saves that build's /offline page with every script, stylesheet and
 *   font the page loads, all or nothing, and deletes every other build's cache when it takes over.
 * - Hashed build assets (/_next/static) and icons are cache-first: they never change. They go in
 *   this build's cache, so they leave with it.
 * - Nothing else is cached. Pages and data are financial records and must not linger on disk. The
 *   /offline page is the one page saved: it is static and holds no data.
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
 * @typedef {{
 *   showNotification: (title: string, options: NotificationOptions & { badge?: string }) => Promise<void>,
 *   installing: { scriptURL: string } | null,
 *   waiting: { scriptURL: string } | null,
 * }} RegistrationLike
 * @typedef {{
 *   addEventListener: ((type: 'install' | 'activate', listener: (event: ExtendableEventLike) => void) => void)
 *     & ((type: 'fetch', listener: (event: FetchEventLike) => void) => void)
 *     & ((type: 'push', listener: (event: PushEventLike) => void) => void)
 *     & ((type: 'notificationclick', listener: (event: NotificationEventLike) => void) => void),
 *   skipWaiting: () => Promise<void>,
 *   clients: ClientsLike,
 *   registration: RegistrationLike,
 *   location: { href: string, origin: string },
 *   navigator: { onLine: boolean },
 * }} WorkerScope
 */

// Pure helpers (no worker state).
/** The only same-origin paths the worker caches (besides the /offline page): immutable, session-free. @param {URL} url */
const isCacheFirst = (url) => url.pathname.startsWith('/_next/static/') || url.pathname.startsWith('/icons/');

/**
 * The build this worker belongs to, from its own URL: /sw.js?v=<build> (D-063). "unversioned" when
 * there is none or it is malformed. Accepts exactly what the build's WORKER_VERSION_PATTERN accepts
 * (apps/web/src/lib/service-worker/version.ts; a test holds the two together).
 * @param {string} scriptUrl
 */
const workerVersion = (scriptUrl) => {
  const version = new URL(scriptUrl).searchParams.get('v');
  return version !== null && /^[\w.-]{1,100}$/u.test(version) ? version : 'unversioned';
};

/** @param {string} version */
const cacheNameFor = (version) => `nett-${version}`;

/**
 * Caches to delete when a worker takes over: every one not in `keep` (its own, and those of newer
 * workers installing or waiting behind it). @param {readonly string[]} keys @param {readonly string[]} keep
 */
const staleCaches = (keys, keep) => keys.filter((key) => !keep.includes(key));

/** Link relations that load something the page needs to render or run. */
const ASSET_RELS = new Set(['stylesheet', 'preload', 'modulepreload']);

/** @param {string | null | undefined} rel */
const isAssetRel = (rel) =>
  (rel ?? '')
    .toLowerCase()
    .split(/\s+/u)
    .some((token) => ASSET_RELS.has(token));

/** @type {Record<string, string>} */
const NAMED_REFERENCES = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>' };

/** Decodes the character references an HTML attribute value can carry (`&amp;` in a query). @param {string} value */
const decodeEntities = (value) =>
  value.replaceAll(/&(?<ref>#x[\da-f]+|#\d+|amp|quot|apos|lt|gt);/giu, (match, /** @type {string} */ ref) => {
    const lower = ref.toLowerCase();
    if (lower.startsWith('#x')) return String.fromCodePoint(Number.parseInt(lower.slice(2), 16));
    if (lower.startsWith('#')) return String.fromCodePoint(Number(lower.slice(1)));
    return NAMED_REFERENCES[lower] ?? match;
  });

/** Attributes of one start tag (the text after its name), by lower-case name; the first of a name wins. @param {string} text */
const tagAttributes = (text) => {
  /** @type {Map<string, string>} */
  const attributes = new Map();
  for (const { groups } of text.matchAll(
    /(?<name>[^\s"'<>/=]+)(?:\s*=\s*(?:"(?<double>[^"]*)"|'(?<single>[^']*)'|(?<bare>[^\s"'=<>`]+)))?/gu,
  )) {
    const key = (groups?.name ?? '').toLowerCase();
    const value = groups?.double ?? groups?.single ?? groups?.bare ?? '';
    if (!attributes.has(key)) attributes.set(key, decodeEntities(value));
  }
  return attributes;
};

/**
 * URLs a page's HTML loads to render and run, as written: <script src> (not nomodule, which every
 * browser with service workers skips) and <link rel=stylesheet|preload|modulepreload href>.
 * @param {string} html
 */
const htmlAssetRefs = (html) => {
  /** @type {string[]} */
  const refs = [];
  for (const { groups } of html.matchAll(/<(?<tag>script|link)\b(?<text>(?:[^>"']|"[^"]*"|'[^']*')*)>/giu)) {
    const attributes = tagAttributes(groups?.text ?? '');
    const isScript = groups?.tag?.toLowerCase() === 'script';
    const ref = isScript ? attributes.get('src') : attributes.get('href');
    if (ref === undefined) continue;
    if (isScript ? !attributes.has('nomodule') : isAssetRel(attributes.get('rel'))) refs.push(ref);
  }
  return refs;
};

/**
 * URLs a Link response header (RFC 8288) preloads. Next sends a page's font preloads this way only,
 * never as tags. @param {string | null} header
 */
const linkHeaderRefs = (header) => {
  /** @type {string[]} */
  const refs = [];
  for (const { groups } of (header ?? '').matchAll(
    /<(?<url>[^>]*)>(?<params>(?:\s*;\s*[^;,"]*(?:"[^"]*")?)*)/gu,
  )) {
    const rel = /(?:^|;)\s*rel\s*=\s*(?:"(?<quoted>[^"]*)"|(?<bare>[^\s;,]+))/iu.exec(groups?.params ?? '');
    const rels = rel?.groups?.quoted ?? rel?.groups?.bare;
    if (groups?.url !== undefined && isAssetRel(rels)) refs.push(groups.url);
  }
  return refs;
};

/** `ref` resolved against `base`, or null when it is no URL (URL.canParse needs Safari 17). @param {string} ref @param {string} base */
const parsedUrl = (ref, base) => {
  try {
    return new URL(ref, base);
  } catch {
    return null;
  }
};

/**
 * What the saved offline page needs: every build asset or icon (`isCacheFirst`) on this origin that
 * its HTML or Link header loads, resolved against the page, each once (Cache.addAll refuses
 * duplicates), in page order. Nothing from another site, and never a page or data.
 * @param {{ html: string, linkHeader: string | null, pageUrl: string }} page
 */
const offlineAssets = ({ html, linkHeader, pageUrl }) => {
  const { origin } = new URL(pageUrl);
  /** @type {Set<string>} */
  const urls = new Set();
  for (const ref of [...htmlAssetRefs(html), ...linkHeaderRefs(linkHeader)]) {
    const url = parsedUrl(ref, pageUrl);
    if (url === null || url.origin !== origin || !isCacheFirst(url)) continue;
    url.hash = '';
    urls.add(url.href);
  }
  return [...urls];
};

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
  const OFFLINE_URL = '/offline';
  /** Shown on notifications, so saved with every build whatever the offline page links. */
  const PUSH_ICONS = ['/icons/icon-192.png', '/icons/badge-96.png'];

  /** @type {WorkerScope} */
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- globalThis is the ServiceWorkerGlobalScope at runtime; the DOM lib cannot say so
  const worker = /** @type {WorkerScope} */ (/** @type {unknown} */ (globalThis));
  const CACHE = cacheNameFor(workerVersion(worker.location.href));

  /**
   * Saves this build's offline page with everything it loads. All or nothing: addAll stores every
   * file or none, and the page goes in last, so a cache that has the page has all of its files. A
   * failed attempt fails the install; the browser keeps the worker it has (and its own complete
   * cache) and tries again on a later page load, overwriting what the failed attempt left.
   */
  const saveOfflinePage = async () => {
    const pageUrl = new URL(OFFLINE_URL, worker.location.origin).href;
    // no-cache: a copy the browser kept could be an earlier build's page.
    const page = await fetch(pageUrl, { cache: 'no-cache' });
    if (!page.ok || page.redirected) throw new Error(`offline page: ${page.status} from ${page.url}`);
    const assets = offlineAssets({
      html: await page.clone().text(),
      linkHeader: page.headers.get('link'),
      pageUrl,
    });
    const icons = PUSH_ICONS.map((path) => new URL(path, pageUrl).href);
    const cache = await caches.open(CACHE);
    await cache.addAll([...new Set([...assets, ...icons])]);
    await cache.put(pageUrl, page);
  };

  const precache = async () => {
    await saveOfflinePage();
    await worker.skipWaiting();
  };

  /**
   * Deletes every other cache. Caches are listed before the newer workers are read: a newer worker
   * becomes `installing` before it creates its cache, so any cache it made is in the list only if
   * it shows as installing or waiting here, and is spared.
   */
  const cleanUp = async () => {
    const keys = await caches.keys();
    const newer = [worker.registration.installing, worker.registration.waiting].flatMap((other) =>
      other === null ? [] : [cacheNameFor(workerVersion(other.scriptURL))],
    );
    await Promise.all(staleCaches(keys, [CACHE, ...newer]).map(async (key) => caches.delete(key)));
    await worker.clients.claim();
  };

  // Only this build's cache: another build's page would load files this build's cache lacks.
  const offlinePage = async () => (await caches.match(OFFLINE_URL, { cacheName: CACHE })) ?? Response.error();

  /** @param {Request} request */
  const cacheFirst = async (request) => {
    const cached = await caches.match(request, { cacheName: CACHE });
    if (cached !== undefined) return cached;
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(CACHE);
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
