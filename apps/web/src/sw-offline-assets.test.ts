// @vitest-environment happy-dom
// @vitest-environment-options { "settings": { "enableJavaScriptEvaluation": true } }
/**
 * The worker's pure helpers (public/sw.js, D-063): which files the saved offline page needs, what a
 * worker's version and cache are called, and which caches it deletes when it takes over.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WORKER_VERSION_PATTERN } from '@/lib/service-worker/version';
import { loadWorker, ORIGIN, unloadWorker } from './sw-harness';
import type { WorkerHelpers } from './sw-harness';

const PAGE = `${ORIGIN}/offline`;
const S = `${ORIGIN}/_next/static`;

/**
 * The shape of a real `next build` /offline page (Next 16, Turbopack), file names made up: two
 * stylesheets, async chunks, a low-priority preload of the bootstrap chunk that is also a script, a
 * nomodule polyfill, icons, inline scripts carrying the RSC payload, and the font preloaded only
 * through the Link header (sent with the page, see LINK).
 */
const NEXT_PAGE = `<!DOCTYPE html><html lang="en" data-theme="light" class="inter_abc-module__x__variable"><head><meta charSet="utf-8"/><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"/><link rel="stylesheet" href="/_next/static/chunks/aa11-fonts.css" data-precedence="next"/><link rel="stylesheet" href="/_next/static/chunks/bb22-app.css" data-precedence="next"/><link rel="preload" as="script" fetchPriority="low" href="/_next/static/chunks/cc33-boot.js"/><script src="/_next/static/chunks/dd44-main.js" async=""></script><script src="/_next/static/chunks/turbopack-ee55.js" async=""></script><script src="/_next/static/chunks/ff66-page.js" async=""></script><meta name="next-size-adjust" content=""/><title>Offline – nett</title><link rel="manifest" href="/manifest.webmanifest"/><link rel="icon" href="/favicon.ico?favicon.0abc.ico" sizes="48x48" type="image/x-icon"/><link rel="apple-touch-icon" href="/apple-icon.png?apple-icon.0def.png" sizes="180x180" type="image/png"/><script>(function(){document.documentElement.dataset.theme='light'})()</script><script src="/_next/static/chunks/gg77-polyfills.js" noModule=""></script></head><body><main><h1>You are offline</h1></main><script src="/_next/static/chunks/cc33-boot.js" id="_R_" async=""></script><script>(self.__next_f=self.__next_f||[]).push([0])</script><script>self.__next_f.push([1,":HL[\\"/_next/static/chunks/aa11-fonts.css\\",\\"style\\"]\\n:HL[\\"/_next/static/media/hh88-s.p.woff2\\",\\"font\\",{\\"crossOrigin\\":\\"\\",\\"type\\":\\"font/woff2\\"}]\\n"])</script></body></html>`;
const LINK =
  '</_next/static/media/hh88-s.p.woff2>; rel=preload; as="font"; crossorigin=""; type="font/woff2"';

describe("the offline page's assets", () => {
  let helpers: WorkerHelpers;
  beforeEach(() => {
    ({ helpers } = loadWorker());
  });
  afterEach(() => {
    unloadWorker();
  });

  function assets(html: string, linkHeader: string | null = null): string[] {
    return helpers.offlineAssets({ html, linkHeader, pageUrl: PAGE });
  }

  it('are every script, stylesheet and font a real Next page loads, once each, in page order', () => {
    expect(assets(NEXT_PAGE, LINK)).toStrictEqual([
      `${S}/chunks/aa11-fonts.css`,
      `${S}/chunks/bb22-app.css`,
      `${S}/chunks/cc33-boot.js`,
      `${S}/chunks/dd44-main.js`,
      `${S}/chunks/turbopack-ee55.js`,
      `${S}/chunks/ff66-page.js`,
      `${S}/media/hh88-s.p.woff2`,
    ]);
  });

  it('take script sources, but not inline scripts or nomodule polyfills that modern browsers skip', () => {
    expect(
      assets(
        '<script src="/_next/static/chunks/a.js"></script><script>var x = 1;</script>' +
          '<script type="module" src="/_next/static/chunks/m.js"></script>' +
          '<script nomodule src="/_next/static/chunks/legacy.js"></script>',
      ),
    ).toStrictEqual([`${S}/chunks/a.js`, `${S}/chunks/m.js`]);
  });

  it('take stylesheets, preloads (fonts too) and module preloads; not icons, manifests or preconnects', () => {
    expect(
      assets(
        '<link rel="stylesheet" href="/_next/static/chunks/a.css">' +
          '<link rel="preload" as="font" href="/_next/static/media/f.woff2" crossorigin="">' +
          '<link rel="modulepreload" href="/_next/static/chunks/m.js">' +
          '<link rel="icon" href="/_next/static/media/icon.png">' +
          '<link rel="manifest" href="/_next/static/manifest.json">' +
          '<link rel="preconnect" href="/_next/static/">',
      ),
    ).toStrictEqual([`${S}/chunks/a.css`, `${S}/media/f.woff2`, `${S}/chunks/m.js`]);
  });

  it('take fonts and other assets preloaded through the Link header, which an HTML page never shows', () => {
    expect(
      assets(
        '',
        '</_next/static/media/a.woff2>; rel=preload; as="font"; crossorigin="", ' +
          '</_next/static/chunks/b.css>; rel="stylesheet preload"; as=style, ' +
          '</_next/static/chunks/c.js>; rel=modulepreload, ' +
          '<https://fonts.example>; rel=preconnect, ' +
          '</_next/static/media/d.woff2>; title="a; b, c"; rel=preload',
      ),
    ).toStrictEqual([`${S}/media/a.woff2`, `${S}/chunks/b.css`, `${S}/chunks/c.js`, `${S}/media/d.woff2`]);
  });

  it('list a file once however often the page names it (addAll refuses duplicates)', () => {
    expect(
      assets(
        '<link rel="preload" as="script" href="/_next/static/chunks/a.js">' +
          '<script src="/_next/static/chunks/a.js"></script>' +
          `<script src="${S}/chunks/a.js"></script>` +
          '<script src="/_next/static/chunks/a.js#again"></script>',
        '</_next/static/chunks/a.js>; rel=preload',
      ),
    ).toStrictEqual([`${S}/chunks/a.js`]);
  });

  it('resolve relative and absolute URLs against the page, keeping the query (deployment ids)', () => {
    expect(
      assets(
        '<script src="_next/static/chunks/relative.js"></script>' +
          '<script src="./_next/static/chunks/dot.js"></script>' +
          `<script src="${S}/chunks/absolute.js"></script>` +
          '<script src="/_next/static/chunks/q.js?dpl=dpl_123"></script>' +
          '<link rel="stylesheet" href="/_next/static/chunks/e.css?dpl=dpl_123&amp;v=2">',
      ),
    ).toStrictEqual([
      `${S}/chunks/relative.js`,
      `${S}/chunks/dot.js`,
      `${S}/chunks/absolute.js`,
      `${S}/chunks/q.js?dpl=dpl_123`,
      `${S}/chunks/e.css?dpl=dpl_123&v=2`,
    ]);
  });

  it('take nothing from another site', () => {
    expect(
      assets(
        '<script src="https://cdn.example/_next/static/chunks/a.js"></script>' +
          '<script src="//cdn.example/_next/static/chunks/b.js"></script>' +
          '<link rel="stylesheet" href="http://localhost:3001/_next/static/chunks/c.css">' +
          '<script src="javascript:alert(1)"></script>' +
          '<script src="data:text/javascript,1"></script>',
        '<https://cdn.example/_next/static/media/f.woff2>; rel=preload',
      ),
    ).toStrictEqual([]);
  });

  it('take nothing that is not a build asset: pages and data are never saved', () => {
    expect(
      assets(
        '<link rel="preload" as="fetch" href="/api/export">' +
          '<script src="/timeline?_rsc=1"></script>' +
          '<link rel="stylesheet" href="/offline">' +
          '<link rel="preload" as="image" href="/institutions/combank.svg">',
        '</sign-in>; rel=preload',
      ),
    ).toStrictEqual([]);
  });

  it('read any attribute quoting and letter case', () => {
    expect(
      assets(
        "<SCRIPT SRC='/_next/static/chunks/single.js'></SCRIPT>" +
          '<script async src=/_next/static/chunks/bare.js></script>' +
          '<LINK REL="StyleSheet" HREF="/_next/static/chunks/upper.css">' +
          '<link data-x="a > b" rel="stylesheet" href="/_next/static/chunks/gt.css">',
      ),
    ).toStrictEqual([
      `${S}/chunks/single.js`,
      `${S}/chunks/bare.js`,
      `${S}/chunks/upper.css`,
      `${S}/chunks/gt.css`,
    ]);
  });

  it('are none for a page that links nothing, or an empty Link header', () => {
    expect([assets(''), assets('<p>Offline</p>', '')]).toStrictEqual([[], []]);
  });
});

describe("a worker's version and cache", () => {
  let helpers: WorkerHelpers;
  beforeEach(() => {
    ({ helpers } = loadWorker());
  });
  afterEach(() => {
    unloadWorker();
  });

  it('come from its own URL: /sw.js?v=<build>', () => {
    const version = helpers.workerVersion(`${ORIGIN}/sw.js?v=dpl_7Gw5ZMBpQA8h9GF832KGp7nwbuh3`);
    expect([version, helpers.cacheNameFor(version)]).toStrictEqual([
      'dpl_7Gw5ZMBpQA8h9GF832KGp7nwbuh3',
      'nett-dpl_7Gw5ZMBpQA8h9GF832KGp7nwbuh3',
    ]);
  });

  it('is "unversioned" without a version, or with one that is malformed', () => {
    expect(
      [
        `${ORIGIN}/sw.js`,
        `${ORIGIN}/sw.js?v=`,
        `${ORIGIN}/sw.js?v=a%20b`,
        `${ORIGIN}/sw.js?v=..%2Fx`,
        `${ORIGIN}/sw.js?v=${'x'.repeat(101)}`,
      ].map((url) => helpers.workerVersion(url)),
    ).toStrictEqual(['unversioned', 'unversioned', 'unversioned', 'unversioned', 'unversioned']);
  });

  it('accepts exactly what the build accepts (WORKER_VERSION_PATTERN)', () => {
    const samples = ['abc', 'dpl_1', 'a.b-c', 'x'.repeat(100), 'x'.repeat(101), 'a b', 'a/b', 'ü', 'a+b', ''];
    expect(
      samples.map(
        (sample) =>
          helpers.workerVersion(`${ORIGIN}/sw.js?v=${encodeURIComponent(sample)}`) !== 'unversioned',
      ),
    ).toStrictEqual(samples.map((sample) => WORKER_VERSION_PATTERN.test(sample)));
  });
});

describe('the caches a worker deletes when it takes over', () => {
  let helpers: WorkerHelpers;
  beforeEach(() => {
    ({ helpers } = loadWorker());
  });
  afterEach(() => {
    unloadWorker();
  });

  it("are every cache but its own: earlier builds', the first worker's, anything else", () => {
    expect(
      helpers.staleCaches(
        ['nett-sw-1-static', 'nett-build-0', 'nett-build-1', 'something-else'],
        ['nett-build-1'],
      ),
    ).toStrictEqual(['nett-sw-1-static', 'nett-build-0', 'something-else']);
  });

  it('spare the cache of a newer worker that is installing or waiting', () => {
    expect(
      helpers.staleCaches(['nett-build-0', 'nett-build-1', 'nett-build-2'], ['nett-build-1', 'nett-build-2']),
    ).toStrictEqual(['nett-build-0']);
  });

  it('are none when only its own cache exists', () => {
    expect(helpers.staleCaches(['nett-build-1'], ['nett-build-1'])).toStrictEqual([]);
  });
});
