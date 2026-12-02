/**
 * Design checkpoint screenshots on synthetic fixtures.
 *
 *   cd apps/web && NETT_UI_FIXTURES=1 bunx next dev -p 3217      # fixture mode, no DB, no session
 *   bun apps/web/scripts/screenshots.ts checkpoint-1 http://localhost:3217
 *
 * Writes docs/screenshots/<checkpoint>/<screen>-<width>-<theme>.png at 390x844 and 1440x900,
 * light and dark (system preference; no theme is stored). Re-run any time.
 */
import { chromium } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';

interface Screen {
  name: string;
  path: string;
  /** Fixture scenario cookie (lib/data/scenario.ts). */
  scenario?: 'default' | 'empty' | 'error';
  /** Prepare the page after load (open a sheet, drop a file…). */
  prepare?: (page: Page) => Promise<void>;
  /** Capture what is on screen only (sheets and dialogs), not the whole page. */
  viewportOnly?: boolean;
}

const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
] as const;
const THEMES = ['light', 'dark'] as const;

async function openSomethingElse(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Something else' }).first().click();
  await page.getByRole('dialog').waitFor();
  await page.waitForTimeout(400);
}

const CHECKPOINTS: Record<string, Screen[]> = {
  'checkpoint-1': [
    { name: 'design', path: '/dev/design' },
    { name: 'design-sheet', path: '/dev/design?sheet=1', viewportOnly: true },
    { name: 'home-empty', path: '/', scenario: 'empty' },
  ],
  'checkpoint-2': [
    { name: 'home', path: '/' },
    { name: 'home-empty', path: '/', scenario: 'empty' },
    { name: 'home-not-ready', path: '/', scenario: 'error' },
    { name: 'questions', path: '/questions' },
    { name: 'questions-something-else', path: '/questions', prepare: openSomethingElse, viewportOnly: true },
    { name: 'import', path: '/import' },
    { name: 'import-reconciled', path: '/import/0b3f1c2e-0007-4000-8000-000000000001' },
    { name: 'import-held-row', path: '/import/0b3f1c2e-0007-4000-8000-000000000002' },
    { name: 'import-held-gap', path: '/import/0b3f1c2e-0007-4000-8000-000000000003' },
  ],
  probe: [
    { name: 'home', path: '/' },
    { name: 'questions', path: '/questions' },
  ],
  final: [
    { name: 'home', path: '/' },
    { name: 'questions', path: '/questions' },
    { name: 'import-reconciled', path: '/import/0b3f1c2e-0007-4000-8000-000000000001' },
    { name: 'timeline', path: '/timeline' },
    { name: 'timeline-detail', path: '/timeline?t=0b3f1c2e-0006-4000-8000-000000000012', viewportOnly: true },
    { name: 'sign-in', path: '/sign-in' },
    { name: 'offline', path: '/offline' },
  ],
};

interface Shot {
  screen: Screen;
  viewport: (typeof VIEWPORTS)[number];
  theme: (typeof THEMES)[number];
}

async function shoot(browser: Browser, base: string, checkpoint: string, shot: Shot): Promise<string> {
  const { screen, viewport, theme } = shot;
  const context = await browser.newContext({
    viewport,
    colorScheme: theme,
    reducedMotion: 'reduce',
    deviceScaleFactor: 2,
    isMobile: viewport.width < 500,
    hasTouch: viewport.width < 500,
  });
  try {
    await context.addCookies([{ name: 'nett-fixture', value: screen.scenario ?? 'default', url: base }]);
    const page = await context.newPage();
    await page.goto(`${base}${screen.path}`, { waitUntil: 'networkidle' });
    await page.evaluate(async () => {
      await document.fonts.ready;
    });
    if (screen.prepare !== undefined) await screen.prepare(page);
    // Grow the viewport to the content instead of a full-page capture, so fixed bars (tab bar,
    // toasts) sit where a person sees them: at the bottom of the screen, not mid-page.
    if (screen.viewportOnly !== true) {
      const height = await page.evaluate(() => document.documentElement.scrollHeight);
      await page.setViewportSize({ width: viewport.width, height: Math.max(viewport.height, height) });
    }
    await page.waitForTimeout(400);
    const file = `docs/screenshots/${checkpoint}/${screen.name}-${viewport.width}-${theme}.png`;
    await page.screenshot({ path: file });
    return file;
  } finally {
    await context.close();
  }
}

/** One shot at a time: deterministic output and a light load on the dev server. */
async function runSequentially(tasks: (() => Promise<string>)[]): Promise<void> {
  const [first, ...rest] = tasks;
  if (first === undefined) return;
  process.stdout.write(`${await first()}\n`);
  await runSequentially(rest);
}

async function main(): Promise<void> {
  const [checkpoint = 'checkpoint-1', base = 'http://localhost:3217'] = process.argv.slice(2);
  const screens = CHECKPOINTS[checkpoint];
  if (screens === undefined) throw new Error(`unknown checkpoint ${checkpoint}`);
  const browser = await chromium.launch();
  try {
    const shots = screens.flatMap((screen) =>
      VIEWPORTS.flatMap((viewport) => THEMES.map((theme): Shot => ({ screen, viewport, theme }))),
    );
    await runSequentially(shots.map((shot) => async () => shoot(browser, base, checkpoint, shot)));
  } finally {
    await browser.close();
  }
}

// oxlint-disable-next-line node/no-top-level-await -- a bun entrypoint script; nothing ever require()s it
await main();
