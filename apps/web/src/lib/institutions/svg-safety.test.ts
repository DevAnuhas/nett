import { describe, expect, it } from 'vitest';
import { svgProblems } from './svg-safety';

const CLEAN =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><defs><linearGradient id="g"><stop offset="0" stop-color="#0a0"/></linearGradient></defs><path fill="url(#g)" d="M0 0h24v24H0z"/><use href="#g"/></svg>';

function svg(inner: string, attrs = 'viewBox="0 0 24 24"'): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" ${attrs}>${inner}</svg>`;
}

describe('svgProblems', () => {
  it('passes a plain vector mark with local gradients and references', () => {
    expect(svgProblems(CLEAN)).toStrictEqual([]);
  });

  it.each([
    ['a script', svg('<script>alert(1)</script>'), 'script'],
    ['a script in another case', svg('<SCRIPT>alert(1)</SCRIPT>'), 'script'],
    ['foreign HTML', svg('<foreignObject><div>x</div></foreignObject>'), 'foreignObject'],
    ['an event handler', svg('<path onload="x()" d="M0 0"/>'), 'event handler'],
    [
      'an event handler on the root',
      svg('<path d="M0 0"/>', 'viewBox="0 0 1 1" onclick="x()"'),
      'event handler',
    ],
    ['an external link', svg('<use href="https://example.com/a.svg#x"/>'), 'external reference'],
    ['an xlink to another file', svg('<use xlink:href="other.svg#x"/>'), 'external reference'],
    ['a javascript URL', svg('<a href="javascript:x()"><path d="M0 0"/></a>'), 'javascript'],
    [
      'an external url() fill',
      svg('<path fill="url(https://example.com/p)" d="M0 0"/>'),
      'external reference',
    ],
    ['a style import', svg('<style>@import url(x.css);</style>'), 'style import'],
    ['an embedded image', svg('<image href="data:image/png;base64,AAAA"/>'), 'image'],
    ['an entity declaration', `<!DOCTYPE svg [<!ENTITY a "b">]>${CLEAN}`, 'entity'],
    ['an iframe', svg('<iframe src="x"></iframe>'), 'embedded document'],
    ['an animation that can swap links', svg('<set attributeName="href" to="javascript:x()"/>'), 'animation'],
  ])('flags %s', (_name, text, problem) => {
    expect(svgProblems(text).some((p) => p.includes(problem))).toBe(true);
  });

  it('needs a viewBox, so the mark scales into its tile', () => {
    expect(
      svgProblems('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><path d="M0 0"/></svg>'),
    ).toStrictEqual(['no viewBox: it cannot scale into the tile']);
  });

  it('is not an SVG at all', () => {
    expect(svgProblems('<html><body>logo</body></html>')).toContain('not an SVG document');
  });

  it('refuses a heavy file: a logo tile needs a few kilobytes', () => {
    const heavy = svg(`<path d="M0 0${' L1 1'.repeat(12_000)}"/>`);
    expect(svgProblems(heavy).some((p) => p.includes('KB'))).toBe(true);
  });
});
