/**
 * Rules the whole website is held to, checked over its source. Each is something a review could
 * miss in one file and a reader would meet on a page.
 */
import { beforeAll, describe, expect, it } from 'vitest';
// The web app's own guard (D-054): one definition of "a control the browser draws" for both apps.
import { findNativeControls, stripComments } from '../../../../web/src/lib/guards/native-controls';
import { TSX_SOURCES, TS_SOURCES, cssSources, linesMatching } from './sources';

const CODE = { ...TSX_SOURCES, ...TS_SOURCES };

/** The same sources with every comment blanked, so prose about a rule is not taken for breaking it. */
function withoutComments(sources: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(sources).map(([file, text]) => [file, stripComments(text)]));
}

/** CSS with its comments blanked: the web's guard reads only script comments. */
function cssWithoutComments(css: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(css).map(([file, text]) => [
      file,
      text.replaceAll(/\/\*[\s\S]*?\*\//gu, (comment) => comment.replaceAll(/[^\n]/gu, ' ')),
    ]),
  );
}

/** The hosts of every full address written in the website's code, comments aside. */
function hostsNamed(): string[] {
  const hosts = Object.values(withoutComments(CODE)).flatMap((text) =>
    [...text.matchAll(/https?:\/\/(?<host>[a-z0-9.-]+)/giu)].map((match) => match.groups?.host ?? ''),
  );
  return [...new Set(hosts)].toSorted();
}

/** The global stylesheet from its Reduce Motion rule to its end. */
function reducedMotionBlock(css: Record<string, string>): string {
  const globals = css['app/globals.css'] ?? '';
  return globals.slice(globals.indexOf('@media (prefers-reduced-motion: reduce)'));
}

describe('the sources these rules read', () => {
  it('are really there: components, modules and stylesheets', async () => {
    const css = await cssSources();
    expect([
      Object.keys(TSX_SOURCES).length > 40,
      Object.keys(TS_SOURCES).length > 15,
      Object.keys(css).length > 10,
    ]).toStrictEqual([true, true, true]);
  });
});

describe('no native form controls', () => {
  it('finds none: no select, checkbox, radio, date, range or colour input, no progress or meter', () => {
    const found = Object.entries(TSX_SOURCES).flatMap(([file, source]) =>
      findNativeControls(source).map((control) => `${file}:${control.line} ${control.control}`),
    );
    expect(found).toStrictEqual([]);
  });

  it('never lets the browser draw its own validation bubble: no required, pattern or email-typed field', () => {
    expect(
      linesMatching(withoutComments(TSX_SOURCES), /\brequired\b|\bpattern=|type=["']email["']/u),
    ).toStrictEqual([]);
  });
});

describe('nothing inline, nothing from anywhere else', () => {
  it('sets no style attribute: the Content-Security-Policy refuses them', () => {
    expect(linesMatching(withoutComments(TSX_SOURCES), /\bstyle=/u)).toStrictEqual([]);
  });

  it('writes no script tag, no raw HTML and no next/script: no page can load a third-party script', () => {
    expect(
      linesMatching(
        withoutComments(CODE),
        /<script|dangerouslySetInnerHTML|next\/script|<iframe|<object|<embed/u,
      ),
    ).toStrictEqual([]);
  });

  it('uses no next/image, which writes a style attribute and would ask an optimiser for pictures', () => {
    expect(linesMatching(withoutComments(CODE), /["']next\/(?:image|legacy\/image)["']/u)).toStrictEqual([]);
  });

  it('loads nothing by address: every src is a path on the website itself', () => {
    expect(linesMatching(withoutComments(TSX_SOURCES), /\bsrc=["'`]https?:/u)).toStrictEqual([]);
  });

  it('names only these hosts, each as a link, a form’s address or a recorded source', () => {
    expect(hostsNamed()).toStrictEqual([
      '3dicons.co',
      '3dicons.sgp1.cdn.digitaloceanspaces.com',
      'app.nettsavings.com',
      'apps.apple.com',
      'github.com',
      'mcp.nettsavings.com',
      'nettsavings.com',
      'qvyiwmqswyertmqhqugc.supabase.co',
      'tools.applemediaservices.com',
      'www.dpa.gov.lk',
      // The Atom feed's XML namespace: a name, never an address anything is loaded from.
      'www.w3.org',
    ]);
  });

  it('sets no cookie and reads none: the website has no session', () => {
    expect(
      linesMatching(
        withoutComments(CODE),
        /cookies\(\)|document\.cookie|Set-Cookie|localStorage|sessionStorage/iu,
      ),
    ).toStrictEqual([]);
  });
});

describe('the design system’s rules', () => {
  let css: Record<string, string> = {};
  let rawCss: Record<string, string> = {};
  beforeAll(async () => {
    rawCss = await cssSources();
    css = cssWithoutComments(rawCss);
  });

  it('names a role, never a value: no hex, rgb or hsl colour outside the generated tokens', () => {
    expect(linesMatching(css, /#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/iu)).toStrictEqual([]);
    expect(linesMatching(withoutComments(TSX_SOURCES), /#[0-9a-f]{6}\b|\brgba?\(|\bhsla?\(/iu)).toStrictEqual(
      [],
    );
  });

  it('has no small capitals with wide spacing: no uppercase transform, no positive tracking', () => {
    expect(linesMatching(css, /text-transform:\s*uppercase|letter-spacing:\s*0?\.\d*[1-9]/u)).toStrictEqual(
      [],
    );
  });

  it('never shows an amount in red: no red, crimson or tomato anywhere', () => {
    expect(linesMatching(css, /:\s*(?:red|crimson|tomato|firebrick)\b/iu)).toStrictEqual([]);
  });

  it('gives every transition and animation a Reduce Motion fallback, once, for the whole website', () => {
    expect(
      [
        'animation-duration: 0.01ms !important',
        'transition-duration: 0.01ms !important',
        'scroll-behavior: auto',
      ].filter((rule) => !reducedMotionBlock(rawCss).includes(rule)),
    ).toStrictEqual([]);
  });

  it('moves nothing by itself: no keyframes, so nothing plays that Reduce Motion would have to stop', () => {
    expect(linesMatching(css, /@keyframes|animation(?:-name)?:/u)).toStrictEqual([]);
  });

  it('removes no focus ring', () => {
    expect(linesMatching(css, /outline:\s*(?:none|0)\b/u)).toStrictEqual([]);
  });
});
