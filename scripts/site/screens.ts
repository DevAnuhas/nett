/**
 * Screenshots of every page of the website at 390 and 1440 px, light and dark, and the checks a
 * screenshot cannot show: one h1, alt text, no sideways scroll, nothing refused by the
 * Content-Security-Policy, no request to any other origin, and Outfit's digits all one width.
 *
 * It needs the built website running (`next start`), and writes outside the repo:
 *
 *   node scripts/site/screens.ts --base http://localhost:4317 --out /some/folder/outside/the/repo
 *
 * Exits 1 when any check fails. Not part of CI: it needs a browser and a running server.
 */
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { parseArgs } from 'node:util';
import { chromium } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';

/** Every page, by the name its screenshots carry. */
export const SCREENS: readonly (readonly [name: string, route: string])[] = [
  ['home', '/'],
  ['download', '/download'],
  ['blog', '/blog'],
  ['mcp', '/mcp'],
  ['mcp-tools', '/mcp/tools'],
  ['privacy', '/privacy'],
  ['terms', '/terms'],
  ['support', '/support'],
  ['news-confirm', '/news/confirm?t=example'],
  ['news-check-your-email', '/news/check-your-email'],
  ['news-try-tomorrow', '/news/try-tomorrow'],
  ['news-form-error', '/news/form-error'],
  ['news-confirmed', '/news/confirmed'],
  ['news-link-expired', '/news/link-expired'],
  ['not-found', '/no-such-page'],
];

const WIDTHS = [390, 1440] as const;
const SCHEMES = ['light', 'dark'] as const;

interface Shot {
  name: string;
  route: string;
  width: (typeof WIDTHS)[number];
  scheme: (typeof SCHEMES)[number];
}

interface Finding {
  screen: string;
  problem: string;
}

interface Run {
  browser: Browser;
  base: string;
  out: string;
}

/** What the page itself can tell: its headings, its images, its width, and Outfit's digits. */
async function inspect(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const problems: string[] = [];
    const headings = document.querySelectorAll('h1').length;
    if (headings !== 1) problems.push(`${headings} h1 elements`);
    const withoutAlt = [...document.querySelectorAll('img')].filter((img) => !img.hasAttribute('alt')).length;
    if (withoutAlt > 0) problems.push(`${withoutAlt} images without alt`);
    const broken = [...document.images].filter((img) => img.complete && img.naturalWidth === 0).length;
    if (broken > 0) problems.push(`${broken} images did not load`);
    const overflow = document.documentElement.scrollWidth - window.innerWidth;
    if (overflow > 0) problems.push(`scrolls sideways by ${overflow}px`);

    const outfit = getComputedStyle(document.documentElement).getPropertyValue('--nett-font-outfit').trim();
    for (const weight of [300, 500, 600]) {
      const widths = new Set<number>();
      for (const digit of '0123456789') {
        const probe = document.createElement('span');
        probe.textContent = digit.repeat(20);
        // Set through the CSSOM, which the Content-Security-Policy allows: it is not markup.
        probe.style.cssText = `position:absolute;visibility:hidden;white-space:nowrap;font-family:${outfit};font-weight:${weight};font-size:70px;font-variant-numeric:tabular-nums`;
        document.body.append(probe);
        widths.add(probe.getBoundingClientRect().width);
        probe.remove();
      }
      if (widths.size !== 1) problems.push(`Outfit ${weight}: digits are ${widths.size} different widths`);
    }
    return problems;
  });
}

/** Scrolls to the foot of the page and back, so pictures that load when they come into view are in the shot. */
async function scrollThrough(page: Page): Promise<void> {
  const { height, step } = await page.evaluate(() => ({
    height: document.body.scrollHeight,
    step: window.innerHeight,
  }));
  for (let y = 0; y < height; y += step) {
    // oxlint-disable-next-line no-await-in-loop -- one step at a time, as a reader scrolls
    await page.evaluate((top) => {
      window.scrollTo(0, top);
    }, y);
    // oxlint-disable-next-line no-await-in-loop -- see above
    await page.waitForTimeout(60);
  }
  await page.evaluate(() => {
    window.scrollTo(0, 0);
  });
  await page.waitForLoadState('networkidle');
}

async function shoot({ browser, base, out }: Run, { name, route, width, scheme }: Shot): Promise<Finding[]> {
  const screen = `${name}-${width}-${scheme}`;
  const context = await browser.newContext({
    viewport: { width, height: width === 390 ? 844 : 900 },
    deviceScaleFactor: width === 390 ? 2 : 1,
    colorScheme: scheme,
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  const problems: string[] = [];
  page.on('console', (message) => {
    // A page the website does not have answers 404, and the browser logs that as an error.
    const expected = name === 'not-found' && message.text().includes('Failed to load resource');
    if (message.type() === 'error' && !expected) problems.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => {
    problems.push(`page error: ${error.message}`);
  });
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.protocol !== 'data:' && url.origin !== base) problems.push(`asked another origin: ${url.origin}`);
  });
  try {
    const response = await page.goto(`${base}${route}`, { waitUntil: 'load' });
    // The HTML as the server sent it: the Content-Security-Policy refuses a style attribute there.
    const html = (await response?.text()) ?? '';
    if (/\sstyle="/u.test(html)) problems.push('the HTML carries a style attribute');
    await page.evaluate(async () => document.fonts.ready);
    await scrollThrough(page);
    problems.push(...(await inspect(page)));
    await page.screenshot({ path: path.join(out, `${screen}.png`), fullPage: true });
  } finally {
    await context.close();
  }
  return problems.map((problem) => ({ screen, problem }));
}

/** Every screenshot to take: each page at each width in each theme. */
function shots(only: string | undefined): Shot[] {
  return SCREENS.filter(([name]) => only === undefined || name === only).flatMap(([name, route]) =>
    WIDTHS.flatMap((width) => SCHEMES.map((scheme) => ({ name, route, width, scheme }))),
  );
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { base: { type: 'string' }, out: { type: 'string' }, only: { type: 'string' } },
  });
  const { base, out, only } = values;
  if (base === undefined || out === undefined) {
    throw new Error('usage: node scripts/site/screens.ts --base <url> --out <folder> [--only <name>]');
  }
  await mkdir(out, { recursive: true });
  const browser = await chromium.launch();
  const findings: Finding[] = [];
  try {
    for (const shot of shots(only)) {
      // oxlint-disable-next-line no-await-in-loop -- one page at a time keeps a shared machine quiet
      findings.push(...(await shoot({ browser, base: new URL(base).origin, out }, shot)));
    }
  } finally {
    await browser.close();
  }
  for (const { screen, problem } of findings) process.stdout.write(`${screen}: ${problem}\n`);
  process.stdout.write(
    findings.length === 0 ? `ok: screenshots in ${out}\n` : `${findings.length} problems\n`,
  );
  process.exitCode = findings.length === 0 ? 0 : 1;
}

if (import.meta.main) {
  // oxlint-disable-next-line node/no-top-level-await -- a CLI entrypoint, never loaded with require()
  await main();
}
