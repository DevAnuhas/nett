// @vitest-environment happy-dom
// @vitest-environment-options { "settings": { "enableJavaScriptEvaluation": true } }
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dispatch, loadWorker, ORIGIN, seedCache, seedCaches, stubFetch, unloadWorker } from './sw-harness';
import type { Harness } from './sw-harness';

function noop(): void {
  // Stand-in for browser APIs whose result the worker ignores.
}

function stubOnline(onLine: boolean): void {
  vi.stubGlobal('navigator', { onLine });
}

interface FetchRequest {
  url: string;
  method?: string;
  mode?: string;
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

const OFFLINE_HTML =
  '<html><head><link rel="stylesheet" href="/_next/static/chunks/app.css"></head>' +
  '<body><h1>You are offline</h1><script src="/_next/static/chunks/app.js" async=""></script></body></html>';
const FONT_LINK = '</_next/static/media/inter.woff2>; rel=preload; as="font"; crossorigin=""';
/** What the worker saves for OFFLINE_HTML, in the order it asks for it. */
const SAVED =
  '/_next/static/chunks/app.css /_next/static/chunks/app.js /_next/static/media/inter.woff2 /icons/icon-192.png /icons/badge-96.png';

function offlinePage(): Response {
  return new Response(OFFLINE_HTML, { headers: { 'content-type': 'text/html', link: FONT_LINK } });
}

function ok(body: string): () => Response {
  return () => new Response(body);
}

/** A build that serves the offline page and every file it names; `broken` paths answer 500. */
function serveBuild(broken: readonly string[] = []) {
  const routes: Record<string, () => Response> = {
    '/offline': offlinePage,
    '/_next/static/chunks/app.css': ok('css'),
    '/_next/static/chunks/app.js': ok('js'),
    '/_next/static/media/inter.woff2': ok('font'),
    '/icons/icon-192.png': ok('icon'),
    '/icons/badge-96.png': ok('badge'),
  };
  for (const path of broken) routes[path] = () => new Response('boom', { status: 500 });
  return stubFetch(routes);
}

describe('service worker', () => {
  let h: Harness;
  beforeEach(() => {
    h = loadWorker();
  });
  afterEach(() => {
    unloadWorker();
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
});

// D-063: each build's worker saves that build's offline page with everything it loads, all or nothing.
describe('installing the worker', () => {
  let h: Harness;
  beforeEach(() => {
    h = loadWorker({ version: 'build-2' });
  });
  afterEach(() => {
    unloadWorker();
  });

  it("saves the offline page and every file it loads in this build's cache, the page last, then takes over", async () => {
    serveBuild();
    await dispatch(h, 'install', {});
    expect(h.log).toStrictEqual([`addAll nett-build-2 ${SAVED}`, 'put nett-build-2 /offline', 'skipWaiting']);
    await expect(
      h.caches.match(`${ORIGIN}/offline`, { cacheName: 'nett-build-2' }).then(async (r) => r?.text()),
    ).resolves.toBe(OFFLINE_HTML);
  });

  it('asks the server for the offline page, not the HTTP cache, and fetches it once', async () => {
    const network = serveBuild();
    await dispatch(h, 'install', {});
    expect(network.requests.filter((r) => r.path === '/offline')).toStrictEqual([
      { path: '/offline', cache: 'no-cache' },
    ]);
  });

  it('fails, saving no page and staying out of the way, when one file cannot be fetched', async () => {
    serveBuild(['/_next/static/media/inter.woff2']);
    await expect(dispatch(h, 'install', {})).rejects.toThrow(/inter\.woff2/u);
    expect(h.log).toStrictEqual([]);
    await expect(h.caches.match(`${ORIGIN}/offline`)).resolves.toBeUndefined();
  });

  it('fails before touching any cache when the offline page is missing or redirected', async () => {
    stubFetch({ '/offline': () => new Response('not here', { status: 404 }) });
    await expect(dispatch(h, 'install', {})).rejects.toThrow(/offline page/u);
    stubFetch({
      '/offline': () => {
        const redirected = offlinePage();
        Object.defineProperty(redirected, 'redirected', { value: true });
        return redirected;
      },
    });
    await expect(dispatch(h, 'install', {})).rejects.toThrow(/offline page/u);
    expect([h.log, [...h.caches.stores.keys()]]).toStrictEqual([[], []]);
  });

  it('completes on a retry over what an interrupted attempt left (files, but never the page)', async () => {
    await seedCache(h.caches, 'nett-build-2', ['/_next/static/chunks/app.css']);
    serveBuild();
    await dispatch(h, 'install', {});
    expect(h.log).toStrictEqual([`addAll nett-build-2 ${SAVED}`, 'put nett-build-2 /offline', 'skipWaiting']);
  });

  it('names its cache after its own URL; a worker registered without a version is "unversioned"', async () => {
    unloadWorker();
    h = loadWorker({ version: null });
    serveBuild();
    await dispatch(h, 'install', {});
    expect([...h.caches.stores.keys()]).toStrictEqual(['nett-unversioned']);
  });
});

describe('the worker taking over', () => {
  let h: Harness;
  beforeEach(() => {
    h = loadWorker({ version: 'build-2' });
  });
  afterEach(() => {
    unloadWorker();
  });

  it("deletes every other cache (earlier builds, the first worker's), then takes the open pages", async () => {
    await seedCaches(h.caches, ['nett-sw-1-static', 'nett-build-1', 'nett-build-2']);
    await dispatch(h, 'activate', {});
    expect([h.log, [...h.caches.stores.keys()]]).toStrictEqual([
      ['delete nett-sw-1-static', 'delete nett-build-1', 'claim'],
      ['nett-build-2'],
    ]);
  });

  it('spares the cache of a newer worker installing or waiting behind it', async () => {
    await seedCaches(h.caches, ['nett-build-1', 'nett-build-2', 'nett-build-3', 'nett-build-4']);
    h.registration.installing = { scriptURL: `${ORIGIN}/sw.js?v=build-4` };
    h.registration.waiting = { scriptURL: `${ORIGIN}/sw.js?v=build-3` };
    await dispatch(h, 'activate', {});
    expect([...h.caches.stores.keys()]).toStrictEqual(['nett-build-2', 'nett-build-3', 'nett-build-4']);
  });

  it('spares a newer worker that starts installing while it lists the caches', async () => {
    await seedCaches(h.caches, ['nett-build-1', 'nett-build-2', 'nett-build-3']);
    h.caches.onKeys = () => {
      h.registration.installing = { scriptURL: `${ORIGIN}/sw.js?v=build-3` };
    };
    await dispatch(h, 'activate', {});
    expect([...h.caches.stores.keys()]).toStrictEqual(['nett-build-2', 'nett-build-3']);
  });
});

// A page streams in for seconds. Relayed through the worker, it dies when the browser stops the
// worker mid-stream and the page never finishes loading (D-062), so online the worker stays out.
describe('page loads', () => {
  let h: Harness;
  beforeEach(async () => {
    h = loadWorker({ version: 'build-2' });
    await seedCache(h.caches, 'nett-build-2', ['/offline']);
  });
  afterEach(() => {
    unloadWorker();
  });

  it('are left to the browser while the device is online', async () => {
    stubOnline(true);
    await expect(fetched(h, { url: `${location.origin}/onboarding`, mode: 'navigate' })).resolves.toBeNull();
  });

  it("are answered with this build's saved offline page while the device is offline, query and all", async () => {
    stubOnline(false);
    const response = await fetched(h, { url: `${location.origin}/timeline?month=2026-11`, mode: 'navigate' });
    await expect(response?.text()).resolves.toBe('seeded /offline');
  });

  it("get a network error offline when this build saved no page, never another build's", async () => {
    unloadWorker();
    h = loadWorker({ version: 'build-3' });
    await seedCache(h.caches, 'nett-build-2', ['/offline']);
    stubOnline(false);
    const response = await fetched(h, { url: `${location.origin}/timeline`, mode: 'navigate' });
    expect(response?.type).toBe('error');
  });

  it('are left alone when they are posts, from other sites, or not page loads', async () => {
    stubOnline(false);
    const results = await Promise.all([
      fetched(h, { url: `${location.origin}/onboarding`, mode: 'navigate', method: 'POST' }),
      fetched(h, { url: 'https://elsewhere.example/', mode: 'navigate' }),
      fetched(h, { url: `${location.origin}/api/export` }),
    ]);
    expect(results).toStrictEqual([null, null, null]);
  });
});

describe('build assets and icons', () => {
  let h: Harness;
  beforeEach(() => {
    h = loadWorker({ version: 'build-2' });
  });
  afterEach(() => {
    unloadWorker();
  });

  it('are served from this build’s cache, online or not', async () => {
    stubOnline(true);
    await seedCache(h.caches, 'nett-build-2', ['/_next/static/chunks/app.js']);
    const response = await fetched(h, { url: `${location.origin}/_next/static/chunks/app.js` });
    await expect(response?.text()).resolves.toBe('seeded /_next/static/chunks/app.js');
  });

  it("are fetched and saved in this build's cache when missing, so they go with it", async () => {
    stubOnline(true);
    await seedCache(h.caches, 'nett-build-1', ['/_next/static/chunks/app.js']);
    serveBuild();
    const response = await fetched(h, { url: `${location.origin}/_next/static/chunks/app.js` });
    await expect(response?.text()).resolves.toBe('js');
    expect(h.log).toStrictEqual(['put nett-build-2 /_next/static/chunks/app.js']);
  });

  it('are not saved when the server answers with an error', async () => {
    stubOnline(true);
    serveBuild(['/icons/icon-192.png']);
    const response = await fetched(h, { url: `${location.origin}/icons/icon-192.png` });
    expect([response?.status, h.log]).toStrictEqual([500, []]);
  });
});
