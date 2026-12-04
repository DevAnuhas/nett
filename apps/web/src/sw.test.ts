// @vitest-environment happy-dom
// @vitest-environment-options { "settings": { "enableJavaScriptEvaluation": true } }
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import swSource from '../public/sw.js?raw';

interface Harness {
  listeners: Map<string, unknown>;
  shown: { title: string; options: { body?: string; data?: { url?: string } } }[];
  opened: string[];
  navigated: string[];
  windows: { url: string; focus: () => Promise<void>; navigate: (url: string) => Promise<void> }[];
}

function noop(): void {
  // Stand-in for browser APIs whose result the worker ignores.
}

async function settled(): Promise<void> {
  // Resolves immediately, like clients.claim() in a test scope.
}

function waitUntil(promises: Promise<unknown>[]) {
  return (promise: Promise<unknown>): void => {
    promises.push(promise);
  };
}

function loadWorker(): Harness {
  const h: Harness = { listeners: new Map(), shown: [], opened: [], navigated: [], windows: [] };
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
    claim: settled,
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

/** Saved responses by path, as the worker's cache answers them. */
function stubCaches(saved: Record<string, Response>): void {
  vi.stubGlobal('caches', {
    match: async (request: string | FetchRequest) =>
      saved[new URL(typeof request === 'string' ? request : request.url, location.origin).pathname],
  });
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

  // A page streams in for seconds. Relayed through the worker, it dies when the browser stops the
  // worker mid-stream and the page never finishes loading (D-062), so online the worker stays out.
  it('leaves page loads to the browser while the device is online', async () => {
    stubOnline(true);
    stubCaches({ '/offline': new Response('offline page') });
    await expect(fetched(h, { url: `${location.origin}/onboarding`, mode: 'navigate' })).resolves.toBeNull();
  });

  it('answers a page load with the saved offline page while the device is offline', async () => {
    stubOnline(false);
    stubCaches({ '/offline': new Response('offline page') });
    const response = await fetched(h, { url: `${location.origin}/timeline`, mode: 'navigate' });
    await expect(response?.text()).resolves.toBe('offline page');
  });

  it('answers an offline page load with a network error when no offline page was saved', async () => {
    stubOnline(false);
    stubCaches({});
    const response = await fetched(h, { url: `${location.origin}/timeline`, mode: 'navigate' });
    expect(response?.type).toBe('error');
  });

  it('serves hashed build assets from its cache, online or not', async () => {
    stubOnline(true);
    stubCaches({ '/_next/static/chunks/app.js': new Response('saved chunk') });
    const response = await fetched(h, { url: `${location.origin}/_next/static/chunks/app.js` });
    await expect(response?.text()).resolves.toBe('saved chunk');
  });

  it('leaves other requests alone: posts, other sites, pages offline from another site', async () => {
    stubOnline(false);
    stubCaches({ '/offline': new Response('offline page') });
    const results = await Promise.all([
      fetched(h, { url: `${location.origin}/onboarding`, mode: 'navigate', method: 'POST' }),
      fetched(h, { url: 'https://elsewhere.example/', mode: 'navigate' }),
      fetched(h, { url: `${location.origin}/api/export` }),
    ]);
    expect(results).toStrictEqual([null, null, null]);
  });

  it('opens Home for a foreign link on click', async () => {
    await dispatch(h, 'notificationclick', clickEvent('https://evil.example/phish'));
    expect(h.opened).toStrictEqual([`${location.origin}/`]);
  });
});
