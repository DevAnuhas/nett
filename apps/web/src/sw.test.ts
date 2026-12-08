// @vitest-environment happy-dom
// @vitest-environment-options { "url": "http://localhost:3000/sw.js", "settings": { "enableJavaScriptEvaluation": true } }
// The URL is the worker's own, as in a browser. It also names the evaluated script in stack traces:
// named after "/", a failing worker test crashed Vitest (it read the folder "/" as a source map, EISDIR)
// instead of being reported.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import swSource from '../public/sw.js?raw';

interface Harness {
  listeners: Map<string, unknown>;
  shown: { title: string; options: { body?: string; data?: { url?: string } } }[];
  opened: string[];
  navigated: string[];
  windows: { url: string; focus: () => Promise<void>; navigate: (url: string) => Promise<void> }[];
  skippedWaiting: number;
  claimed: number;
}

/** The cache the worker keeps its offline snapshot in (D-112). */
const SNAPSHOT = 'nett-sw-2-offline';

function noop(): void {
  // Stand-in for browser APIs whose result the worker ignores.
}

function waitUntil(promises: Promise<unknown>[]) {
  return (promise: Promise<unknown>): void => {
    promises.push(promise);
  };
}

function loadWorker(): Harness {
  const h: Harness = {
    listeners: new Map(),
    shown: [],
    opened: [],
    navigated: [],
    windows: [],
    skippedWaiting: 0,
    claimed: 0,
  };
  vi.spyOn(globalThis, 'addEventListener').mockImplementation((type: string, listener: unknown) => {
    h.listeners.set(type, listener);
  });
  vi.stubGlobal('registration', {
    showNotification: async (title: string, options: Harness['shown'][number]['options']) => {
      h.shown.push({ title, options });
    },
  });
  vi.stubGlobal('clients', {
    matchAll: async () => h.windows,
    openWindow: async (url: string) => {
      h.opened.push(url);
    },
    claim: async () => {
      h.claimed += 1;
    },
  });
  vi.stubGlobal('skipWaiting', async () => {
    h.skippedWaiting += 1;
  });
  const script = document.createElement('script');
  script.textContent = swSource;
  document.head.append(script);
  script.remove();
  return h;
}

async function dispatch(h: Harness, type: string, event: Record<string, unknown>): Promise<void> {
  const pending: Promise<unknown>[] = [];
  const listener = h.listeners.get(type);
  if (typeof listener !== 'function') throw new TypeError(`no ${type} listener`);
  Reflect.apply(listener, globalThis, [{ ...event, waitUntil: waitUntil(pending) }]);
  await Promise.all(pending);
}

interface FetchRequest {
  url: string;
  method?: string;
  mode?: string;
}

/** The full URL of a request or path, as Cache Storage keys it (the query is part of it). */
function href(request: string | FetchRequest): string {
  return new URL(typeof request === 'string' ? request : request.url, location.origin).href;
}

/** A URL as a same-origin path with its query, the way the tests name things. */
function pathOf(url: string): string {
  const parsed = new URL(url);
  return `${parsed.pathname}${parsed.search}`;
}

interface SavedCaches {
  /** Every cache by name, with the paths it holds, sorted. */
  contents: () => Record<string, string[]>;
  /** The paths one cache holds, sorted; none when there is no such cache. */
  paths: (name: string) => string[];
  /** The text saved for a path in a cache, or null. */
  text: (name: string, path: string) => Promise<string | null>;
}

/** The paths a cache store holds, sorted; none when there is no store. */
function pathsIn(store: Map<string, Response> | undefined): string[] {
  return [...(store?.keys() ?? [])].map((url) => pathOf(url)).toSorted();
}

/** A Cache over an in-memory store, with the parts the worker uses. See stubCacheStorage. */
function cacheOver(store: Map<string, Response>) {
  return {
    match: async (request: string | FetchRequest) => store.get(href(request))?.clone(),
    put: async (request: string | FetchRequest, response: Response) => {
      store.set(href(request), response);
    },
    addAll: async (requests: string[]) => {
      const urls = requests.map((request) => href(request));
      if (new Set(urls).size !== urls.length) {
        throw new DOMException('duplicate request', 'InvalidStateError');
      }
      const responses = await Promise.all(urls.map(async (url) => fetch(url)));
      if (responses.some((response) => !response.ok)) throw new TypeError('a request failed');
      for (const [index, url] of urls.entries()) store.set(url, responses[index] ?? Response.error());
    },
    keys: async () => [...store.keys()].map((url) => ({ url })),
    delete: async (request: string | FetchRequest) => store.delete(href(request)),
  };
}

/**
 * An in-memory Cache Storage with the parts the worker uses. Like the real one, it keys by full URL,
 * and addAll fetches everything first and saves nothing unless every response is ok and no request
 * is listed twice (the real addAll rejects duplicates with InvalidStateError).
 */
function stubCacheStorage(initial: Record<string, Record<string, string>> = {}): SavedCaches {
  const stores = new Map<string, Map<string, Response>>();
  for (const [name, saved] of Object.entries(initial)) {
    stores.set(name, new Map(Object.entries(saved).map(([path, body]) => [href(path), new Response(body)])));
  }
  const storeNamed = (name: string): Map<string, Response> => {
    const store = stores.get(name) ?? new Map<string, Response>();
    stores.set(name, store);
    return store;
  };
  vi.stubGlobal('caches', {
    open: async (name: string) => cacheOver(storeNamed(name)),
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
    match: async (request: string | FetchRequest) =>
      [...stores.values()]
        .find((store) => store.has(href(request)))
        ?.get(href(request))
        ?.clone(),
  });
  return {
    contents: () => Object.fromEntries([...stores].map(([name, store]) => [name, pathsIn(store)])),
    paths: (name) => pathsIn(stores.get(name)),
    text: async (name, path) => (await stores.get(name)?.get(href(path))?.clone().text()) ?? null,
  };
}

interface Network {
  /** What the worker fetched: the path with its query, and the options it passed. */
  requests: { path: string; init: RequestInit | undefined }[];
}

/** The network as the worker sees it: a response per path (with query); any other path is a 404. */
function stubNetwork(routes: Record<string, () => Response>): Network {
  const network: Network = { requests: [] };
  vi.stubGlobal('fetch', async (input: string | FetchRequest, init?: RequestInit) => {
    const path = pathOf(href(input));
    network.requests.push({ path, init });
    const route = routes[path];
    return route === undefined ? new Response('not found', { status: 404 }) : route();
  });
  return network;
}

function ok(body: string) {
  return (): Response => new Response(body);
}

function failing(status: number) {
  return (): Response => new Response('error', { status });
}

function redirected(body: string) {
  return (): Response => {
    const response = new Response(body);
    Object.defineProperty(response, 'redirected', { value: true });
    return response;
  };
}

function stubOnline(onLine: boolean): void {
  vi.stubGlobal('navigator', { onLine });
}

/** Dispatches a fetch event: the response the worker answered with, or null when it left it alone. */
async function fetched(h: Harness, request: FetchRequest): Promise<Response | null> {
  const answer: { response: Promise<Response> | null } = { response: null };
  await dispatch(h, 'fetch', {
    request: { method: 'GET', mode: 'cors', ...request },
    respondWith: (response: Promise<Response>) => {
      answer.response = response;
    },
  });
  return (await answer.response) ?? null;
}

function pushEvent(payload: unknown) {
  return { data: { json: () => payload, text: () => JSON.stringify(payload) } };
}

function clickEvent(url: unknown) {
  return { notification: { close: noop, data: { url } } };
}

/** The notification icons the worker always saves. */
const ICONS = { '/icons/icon-192.png': ok('icon'), '/icons/badge-96.png': ok('badge') };

/**
 * The offline page as a production build serves it: a stylesheet, a font preload, scripts, a favicon
 * with a hash query, and the inline RSC payload naming its client chunks in escaped strings.
 */
const OFFLINE_HTML = String.raw`<!DOCTYPE html><html lang="en"><head>
<link rel="stylesheet" href="/_next/static/chunks/app.css" data-precedence="next"/>
<link rel="preload" href="/_next/static/media/inter-s.p.woff2" as="font" crossorigin="" type="font/woff2"/>
<link rel="preload" as="script" fetchPriority="low" href="/_next/static/chunks/runtime.js"/>
<script src="/_next/static/chunks/runtime.js" async=""></script>
<script src="/_next/static/chunks/main.js" async=""></script>
<link rel="icon" href="/icon.svg?icon.0b1c2d" type="image/svg+xml" sizes="any"/>
</head><body><main><h1>You are offline</h1></main>
<script>self.__next_f.push([1,"2:I[4821,[\"/_next/static/chunks/reload-button.js\",\"/_next/static/chunks/main.js\"],\"ReloadButton\"]\n"])</script>
</body></html>`;

const OFFLINE_ASSETS = {
  '/_next/static/chunks/app.css': ok('css'),
  '/_next/static/media/inter-s.p.woff2': ok('font'),
  '/_next/static/chunks/runtime.js': ok('runtime'),
  '/_next/static/chunks/main.js': ok('main'),
  '/_next/static/chunks/reload-button.js': ok('reload button'),
};

/** Installs against a network serving the offline page `html` and `routes`; returns what was saved. */
async function install(h: Harness, html: string, routes: Record<string, () => Response> = {}) {
  const saved = stubCacheStorage();
  const network = stubNetwork({ '/offline': ok(html), ...ICONS, ...routes });
  await dispatch(h, 'install', {});
  return { saved: saved.paths(SNAPSHOT), network, text: saved.text };
}

describe('service worker', () => {
  let h: Harness;
  beforeEach(() => {
    h = loadWorker();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('registers every handler it needs', () => {
    expect([...h.listeners.keys()].toSorted()).toStrictEqual([
      'activate',
      'fetch',
      'install',
      'notificationclick',
      'push',
    ]);
  });

  it('shows the pushed notification with its link', async () => {
    await dispatch(
      h,
      'push',
      pushEvent({ title: 'Payday', body: 'Move Rs 50,000.00 to savings?', url: '/questions' }),
    );
    const [shown] = h.shown;
    expect(shown?.title).toBe('Payday');
    expect(shown?.options.body).toBe('Move Rs 50,000.00 to savings?');
    expect(shown?.options.data).toStrictEqual({ url: '/questions' });
  });

  it('never carries a foreign link in a notification', async () => {
    await dispatch(h, 'push', pushEvent({ title: 'x', url: 'https://evil.example/' }));
    await dispatch(h, 'push', pushEvent({ title: 'y', url: '//evil.example' }));
    expect(h.shown.map((n) => n.options.data?.url)).toStrictEqual(['/', '/']);
  });

  it('falls back to a calm default for an empty push', async () => {
    await dispatch(h, 'push', { data: null });
    expect(h.shown[0]?.title).toBe('nett');
  });

  it('opens a window on the notification link when none is open', async () => {
    await dispatch(h, 'notificationclick', clickEvent('/timeline?t=abc'));
    expect(h.opened).toStrictEqual([`${location.origin}/timeline?t=abc`]);
  });

  it('focuses and navigates an open window instead of opening another', async () => {
    const focused: string[] = [];
    h.windows.push({
      url: `${location.origin}/`,
      focus: async () => {
        focused.push('yes');
      },
      navigate: async (url: string) => {
        h.navigated.push(url);
      },
    });
    await dispatch(h, 'notificationclick', clickEvent('/questions'));
    expect(focused).toStrictEqual(['yes']);
    expect(h.navigated).toStrictEqual([`${location.origin}/questions`]);
    expect(h.opened).toStrictEqual([]);
  });

  it('opens Home for a foreign link on click', async () => {
    await dispatch(h, 'notificationclick', clickEvent('https://evil.example/phish'));
    expect(h.opened).toStrictEqual([`${location.origin}/`]);
  });

  describe('while the device is online', () => {
    // A response relayed through the worker dies when the browser stops the worker mid-relay: a page
    // that never finishes loading (D-062), or a build chunk that never arrives, so the page never
    // hydrates (D-112). Online, the browser and its HTTP cache load everything themselves.
    it('answers no request at all, saved or not, and fetches nothing itself', async () => {
      stubOnline(true);
      stubCacheStorage({
        [SNAPSHOT]: {
          '/offline': 'offline page',
          '/_next/static/chunks/main.js': 'saved chunk',
          '/icons/icon-192.png': 'saved icon',
        },
      });
      const network = stubNetwork({});
      const results = await Promise.all([
        fetched(h, { url: `${location.origin}/onboarding`, mode: 'navigate' }),
        fetched(h, { url: `${location.origin}/_next/static/chunks/main.js` }),
        fetched(h, { url: `${location.origin}/_next/static/chunks/not-saved.js` }),
        fetched(h, { url: `${location.origin}/icons/icon-192.png` }),
        fetched(h, { url: `${location.origin}/api/export` }),
        fetched(h, { url: `${location.origin}/timeline?_rsc=1x2y3` }),
        fetched(h, { url: 'https://elsewhere.example/_next/static/chunks/main.js' }),
        fetched(h, { url: `${location.origin}/onboarding`, mode: 'navigate', method: 'POST' }),
      ]);
      expect(results).toStrictEqual([null, null, null, null, null, null, null, null]);
      expect(network.requests).toStrictEqual([]);
    });
  });

  describe('while the device is offline', () => {
    it('answers a page load with the saved offline page', async () => {
      stubOnline(false);
      stubCacheStorage({ [SNAPSHOT]: { '/offline': 'offline page' } });
      const response = await fetched(h, { url: `${location.origin}/timeline`, mode: 'navigate' });
      await expect(response?.text()).resolves.toBe('offline page');
    });

    it('answers a page load with a network error when no offline page was saved', async () => {
      stubOnline(false);
      stubCacheStorage();
      const response = await fetched(h, { url: `${location.origin}/timeline`, mode: 'navigate' });
      expect(response?.type).toBe('error');
    });

    it('serves the saved build assets and icons, so the offline page is styled and hydrates', async () => {
      stubOnline(false);
      stubCacheStorage({
        [SNAPSHOT]: {
          '/_next/static/chunks/main.js': 'saved chunk',
          '/_next/static/chunks/app.css?dpl=dpl_1': 'saved css',
          '/icons/icon-192.png': 'saved icon',
        },
      });
      const network = stubNetwork({});
      const responses = await Promise.all([
        fetched(h, { url: `${location.origin}/_next/static/chunks/main.js` }),
        fetched(h, { url: `${location.origin}/_next/static/chunks/app.css?dpl=dpl_1` }),
        fetched(h, { url: `${location.origin}/icons/icon-192.png` }),
      ]);
      await expect(Promise.all(responses.map(async (r) => r?.text()))).resolves.toStrictEqual([
        'saved chunk',
        'saved css',
        'saved icon',
      ]);
      expect(network.requests).toStrictEqual([]);
    });

    it('sends a build asset it has not saved to the network', async () => {
      stubOnline(false);
      stubCacheStorage({ [SNAPSHOT]: {} });
      const network = stubNetwork({ '/_next/static/media/cyrillic.woff2': ok('from the network') });
      const response = await fetched(h, { url: `${location.origin}/_next/static/media/cyrillic.woff2` });
      await expect(response?.text()).resolves.toBe('from the network');
      expect(network.requests.map((r) => r.path)).toStrictEqual(['/_next/static/media/cyrillic.woff2']);
    });

    it('leaves other requests alone: posts, other sites, other paths', async () => {
      stubOnline(false);
      stubCacheStorage({ [SNAPSHOT]: { '/offline': 'offline page' } });
      const results = await Promise.all([
        fetched(h, { url: `${location.origin}/onboarding`, mode: 'navigate', method: 'POST' }),
        fetched(h, { url: 'https://elsewhere.example/', mode: 'navigate' }),
        fetched(h, { url: 'https://elsewhere.example/_next/static/chunks/main.js' }),
        fetched(h, { url: `${location.origin}/api/export` }),
        fetched(h, { url: `${location.origin}/timeline?_rsc=1x2y3` }),
      ]);
      expect(results).toStrictEqual([null, null, null, null, null]);
    });
  });

  describe('install', () => {
    it('saves the offline page, every build asset its HTML names, and the notification icons', async () => {
      const { saved, text } = await install(h, OFFLINE_HTML, OFFLINE_ASSETS);
      expect(saved).toStrictEqual([
        '/_next/static/chunks/app.css',
        '/_next/static/chunks/main.js',
        '/_next/static/chunks/reload-button.js',
        '/_next/static/chunks/runtime.js',
        '/_next/static/media/inter-s.p.woff2',
        '/icons/badge-96.png',
        '/icons/icon-192.png',
        '/offline',
      ]);
      await expect(text(SNAPSHOT, '/offline')).resolves.toBe(OFFLINE_HTML);
      expect(h.skippedWaiting).toBe(1);
    });

    it('keeps nothing else in its cache storage', async () => {
      const saved = stubCacheStorage();
      stubNetwork({ '/offline': ok(OFFLINE_HTML), ...ICONS, ...OFFLINE_ASSETS });
      await dispatch(h, 'install', {});
      expect(Object.keys(saved.contents())).toStrictEqual([SNAPSHOT]);
    });

    it('loads the offline page past the HTTP cache, so it names assets of the live build', async () => {
      const { network } = await install(h, OFFLINE_HTML, OFFLINE_ASSETS);
      const page = network.requests.filter((r) => r.path === '/offline');
      expect(page.map((r) => r.init?.cache)).toStrictEqual(['no-cache']);
    });

    it('reads absolute URLs of its own origin as paths and skips other origins', async () => {
      const { host } = location;
      const html = String.raw`
        <script src="${location.origin}/_next/static/chunks/absolute.js"></script>
        <script src="//${host}/_next/static/chunks/scheme-relative.js"></script>
        <script src="https://cdn.example/_next/static/chunks/cdn.js"></script>
        <script src="//cdn.example/_next/static/chunks/cdn-scheme-relative.js"></script>
        <script>self.__next_f.push([1,"[\"https://cdn.example/_next/static/chunks/cdn-payload.js\"]"])</script>`;
      const { saved } = await install(h, html, {
        '/_next/static/chunks/absolute.js': ok('a'),
        '/_next/static/chunks/scheme-relative.js': ok('b'),
      });
      expect(saved).toStrictEqual([
        '/_next/static/chunks/absolute.js',
        '/_next/static/chunks/scheme-relative.js',
        '/icons/badge-96.png',
        '/icons/icon-192.png',
        '/offline',
      ]);
    });

    it('keeps an asset’s query string, reading &amp; in an attribute as &', async () => {
      const html = String.raw`
        <script src="/_next/static/chunks/main.js?dpl=dpl_1"></script>
        <link rel="stylesheet" href="/_next/static/chunks/app.css?v=2&amp;dpl=dpl_1"/>`;
      const { saved } = await install(h, html, {
        '/_next/static/chunks/main.js?dpl=dpl_1': ok('main'),
        '/_next/static/chunks/app.css?v=2&dpl=dpl_1': ok('css'),
      });
      expect(saved.filter((path) => path.startsWith('/_next/'))).toStrictEqual([
        '/_next/static/chunks/app.css?v=2&dpl=dpl_1',
        '/_next/static/chunks/main.js?dpl=dpl_1',
      ]);
    });

    it('saves an asset once however often the page names it', async () => {
      const html = String.raw`
        <link rel="preload" as="script" href="/_next/static/chunks/main.js"/>
        <script src="/_next/static/chunks/main.js"></script>
        <script src="${location.origin}/_next/static/chunks/main.js"></script>
        <script>self.__next_f.push([1,"[\"/_next/static/chunks/main.js\",\"/_next/static/chunks/main.js\"]"])</script>`;
      const { saved, network } = await install(h, html, { '/_next/static/chunks/main.js': ok('main') });
      expect(saved.filter((path) => path.startsWith('/_next/'))).toStrictEqual([
        '/_next/static/chunks/main.js',
      ]);
      expect(network.requests.filter((r) => r.path === '/_next/static/chunks/main.js')).toHaveLength(1);
    });

    it('skips what only looks like a build asset: a deeper path, a bare folder, a path that climbs out', async () => {
      const html = String.raw`
        <script src="/app/_next/static/chunks/nested.js"></script>
        <p>files live in "/_next/static/chunks/"</p>
        <script src="/_next/static/../secret.js"></script>`;
      const { saved, network } = await install(h, html);
      expect(saved).toStrictEqual(['/icons/badge-96.png', '/icons/icon-192.png', '/offline']);
      expect(network.requests.map((r) => r.path).toSorted()).toStrictEqual([
        '/icons/badge-96.png',
        '/icons/icon-192.png',
        '/offline',
      ]);
    });

    it('still installs, with the page and icons alone, when the page names no build asset', async () => {
      const { saved } = await install(h, '<!DOCTYPE html><html><body><h1>You are offline</h1></body></html>');
      expect(saved).toStrictEqual(['/icons/badge-96.png', '/icons/icon-192.png', '/offline']);
      expect(h.skippedWaiting).toBe(1);
    });

    it('does not install while the offline page cannot be loaded', async () => {
      const saved = stubCacheStorage();
      stubNetwork({ '/offline': failing(503), ...ICONS });
      await expect(dispatch(h, 'install', {})).rejects.toThrow('offline page');
      expect(saved.paths(SNAPSHOT)).toStrictEqual([]);
      expect(h.skippedWaiting).toBe(0);
    });

    it('does not install when the offline page answers with a redirect', async () => {
      // A redirected response cannot answer a page load (the browser refuses it), so it is no offline page.
      const saved = stubCacheStorage();
      stubNetwork({ '/offline': redirected('<h1>Sign in</h1>'), ...ICONS });
      await expect(dispatch(h, 'install', {})).rejects.toThrow('offline page');
      expect(saved.paths(SNAPSHOT)).toStrictEqual([]);
      expect(h.skippedWaiting).toBe(0);
    });

    it('saves no partial snapshot when an asset fails: the page would load without it', async () => {
      // The browser installs again on the next page load (the registrar asks for an update).
      const saved = stubCacheStorage();
      stubNetwork({
        '/offline': ok(OFFLINE_HTML),
        ...ICONS,
        ...OFFLINE_ASSETS,
        '/_next/static/chunks/main.js': failing(404),
      });
      await expect(dispatch(h, 'install', {})).rejects.toThrow('a request failed');
      expect(saved.paths(SNAPSHOT)).toStrictEqual([]);
      expect(h.skippedWaiting).toBe(0);
    });

    it('replaces an earlier snapshot in its cache instead of adding to it', async () => {
      // A changed sw.js installs again under the same VERSION, into the same cache.
      const saved = stubCacheStorage({
        [SNAPSHOT]: {
          '/offline': 'last week’s offline page',
          '/_next/static/chunks/last-week.js': 'old chunk',
          '/icons/icon-192.png': 'old icon',
        },
      });
      stubNetwork({ '/offline': ok(OFFLINE_HTML), ...ICONS, ...OFFLINE_ASSETS });
      await dispatch(h, 'install', {});
      expect(saved.paths(SNAPSHOT)).toStrictEqual([
        '/_next/static/chunks/app.css',
        '/_next/static/chunks/main.js',
        '/_next/static/chunks/reload-button.js',
        '/_next/static/chunks/runtime.js',
        '/_next/static/media/inter-s.p.woff2',
        '/icons/badge-96.png',
        '/icons/icon-192.png',
        '/offline',
      ]);
      await expect(saved.text(SNAPSHOT, '/offline')).resolves.toBe(OFFLINE_HTML);
      await expect(saved.text(SNAPSHOT, '/icons/icon-192.png')).resolves.toBe('icon');
    });
  });

  describe('activate', () => {
    it('deletes every other cache, the old ever-growing one among them, and takes over open pages', async () => {
      const saved = stubCacheStorage({
        'nett-sw-1-static': { '/offline': 'old', '/_next/static/chunks/deploy-41.js': 'old chunk' },
        'nett-sw-20-offline': { '/offline': 'a later version' },
        [SNAPSHOT]: { '/offline': 'offline page' },
      });
      await dispatch(h, 'activate', {});
      expect(saved.contents()).toStrictEqual({ [SNAPSHOT]: ['/offline'] });
      expect(h.claimed).toBe(1);
    });
  });
});
