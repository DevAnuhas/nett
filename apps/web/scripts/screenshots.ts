/**
 * Design checkpoint screenshots on synthetic fixtures.
 *
 *   cd apps/web && NETT_UI_FIXTURES=1 bunx next dev -p 3217      # fixture mode, no DB, no session
 *   bun apps/web/scripts/screenshots.ts checkpoint-3 http://localhost:3217
 *   bun apps/web/scripts/screenshots.ts checkpoint-3 http://localhost:3217 home,cash-count   # just these
 *   bun apps/web/scripts/screenshots.ts ux-review/after-run-3 http://localhost:3217 - before   # all, labelled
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
  scenario?: 'default' | 'empty' | 'error' | 'demo';
  /** Prepare the page after load (open a sheet, drop a file…). */
  prepare?: (page: Page) => Promise<void>;
  /** Capture what is on screen only (sheets and dialogs), not the whole page. */
  viewportOnly?: boolean;
  /** Only these width-theme pairs ('390-light'); all four when absent. */
  variants?: readonly Variant[];
}

type Variant = `${390 | 1440}-${'light' | 'dark'}`;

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

const CASH_ACCOUNT = '/timeline?account=0b3f1c2e-0001-4000-8000-000000000004';
const MONEY_IN_QUESTION = '0b3f1c2e-0005-4000-8000-000000000007';
const ANSWERED_QUESTION = '0b3f1c2e-0005-4000-8000-0000000000ff';

async function settle(page: Page): Promise<void> {
  await page.waitForTimeout(300);
}

async function openSheet(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name }).first().click();
  await page.getByRole('dialog').waitFor();
  await settle(page);
}

async function confirmUndoRule(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Undo rule' }).first().click();
  await page.getByRole('alertdialog').waitFor();
  await settle(page);
}

async function createDeviceToken(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Add device' }).click();
  await page.getByRole('textbox', { name: 'Device name' }).fill('iPad');
  await page.getByRole('button', { name: 'Create device token' }).click();
  await page.getByRole('textbox', { name: 'Device token' }).waitFor();
}

/** "Add the Nett Shortcut" with the clipboard allowed: the token is copied and the file opens. */
async function addShortcut(page: Page): Promise<void> {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.getByRole('button', { name: 'Add the Nett Shortcut' }).click();
  await page.getByRole('status').filter({ hasText: 'Token copied' }).waitFor();
}

/** The same tap when the browser refuses the clipboard: the token is shown to copy by hand. */
async function addShortcutWithoutClipboard(page: Page): Promise<void> {
  await page.evaluate(() => {
    navigator.clipboard.write = async () => {
      throw new DOMException('Write permission denied', 'NotAllowedError');
    };
  });
  await page.getByRole('button', { name: 'Add the Nett Shortcut' }).click();
  await page.getByText('Copy this token, then add the shortcut').waitFor();
}

/** Step 2's iOS 26 automation, unfolded. */
async function openIos26Steps(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'On iOS 26?' }).click();
  await page.getByText('Choose Message, and type one space in Message Contains.').waitFor();
}

async function openManualSetup(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Set it up manually' }).click();
  await page.getByRole('heading', { name: 'Only bank alerts' }).waitFor();
}

async function createAgentToken(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Create agent token' }).click();
  await page.getByRole('textbox', { name: 'Token name' }).fill('Claude Code laptop');
  await page.getByRole('radio', { name: 'Read and write' }).click();
  await page.getByRole('button', { name: 'Create token' }).click();
  await page.getByRole('textbox', { name: 'Agent token' }).waitFor();
}

async function hearTestSms(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Listen for an alert' }).click();
  await page.getByText(/Heard from iPhone 15 at/u).waitFor({ timeout: 20_000 });
}

async function openAddAccount(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Add account' }).click();
  await page.getByRole('textbox', { name: 'Account name' }).fill('Sampath Everyday');
  await page.getByRole('textbox', { name: 'Card ending' }).fill('0932');
}

async function fastAdd(page: Page): Promise<void> {
  await openSheet(page, 'Add a payment');
  await page.getByRole('textbox', { name: 'Amount and what for' }).fill('850 lunch');
  await settle(page);
}

async function countCash(page: Page): Promise<void> {
  await openSheet(page, 'Count cash');
  await page.getByRole('textbox', { name: 'Cash you have' }).fill('3,000');
  await page.getByRole('button', { name: 'Save count' }).click();
  await page.getByText(/went untracked/u).waitFor();
  await settle(page);
}

async function openBankPicker(page: Page): Promise<void> {
  await page.locator('#accounts').getByRole('button', { name: 'Add account' }).click();
  await page.getByRole('combobox', { name: 'Bank' }).click();
  await page.getByRole('searchbox', { name: 'Search banks' }).waitFor();
  await page.waitForTimeout(500);
}

async function scrollPastHero(page: Page): Promise<void> {
  await page.mouse.wheel(0, 700);
  await page.waitForTimeout(500);
}

const CARD_ACCOUNT = '/timeline?account=0b3f1c2e-0001-4000-8000-000000000003';
const COMBANK_ACCOUNT = '/timeline?account=0b3f1c2e-0001-4000-8000-000000000001';
const MMF_ACCOUNT = '/timeline?account=0b3f1c2e-0001-4000-8000-000000000005';
/** "100000000001:Int.Pd:…": a bare bank reference titled "Interest". */
const INTEREST_ROW = '/timeline?t=0b3f1c2e-0006-4000-8000-000000000020';

async function answerFirstQuestion(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Groceries' }).first().click();
  await page.locator('[data-sonner-toast]').first().waitFor();
}

async function scrollToDevices(page: Page): Promise<void> {
  await page.evaluate(() => {
    document.querySelector('#devices')?.scrollIntoView({ block: 'start' });
  });
  await settle(page);
}

async function scrollToActivity(page: Page): Promise<void> {
  await page.locator('#notifications').scrollIntoViewIfNeeded();
  await page.evaluate(() => {
    document.querySelector('#notifications')?.scrollIntoView({ block: 'start' });
  });
  await settle(page);
}

async function openCategoryFilter(page: Page): Promise<void> {
  await page.getByRole('combobox', { name: 'Category' }).click();
  await page.getByRole('listbox', { name: 'Category' }).waitFor();
  await settle(page);
}

async function openDatePicker(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Any date' }).click();
  await page.getByRole('combobox', { name: 'From' }).click();
  await page.getByRole('grid').waitFor();
  await settle(page);
}

/** A synthetic statement from the parser fixtures (invented merchants and numbers). */
const SAMPLE_STATEMENT = 'packages/core/test/fixtures/scenarios/two-bank-nov-2026/combank.csv';

async function openImportConfirm(page: Page): Promise<void> {
  const input = page.getByLabel('Statement file');
  await input.waitFor({ state: 'attached' });
  await page.waitForFunction(
    () => document.querySelector<HTMLInputElement>('input[type=file]')?.disabled === false,
  );
  await input.setInputFiles(SAMPLE_STATEMENT);
  await page.getByRole('alertdialog', { name: 'Import this statement?' }).waitFor();
  await settle(page);
}

async function openTypedConfirm(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Start over' }).click();
  await page.getByRole('textbox', { name: 'Type start over to confirm' }).fill('start over');
  await settle(page);
}

async function openSharedBillCategory(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Add shared bill' }).click();
  await page.getByRole('combobox', { name: 'My share category' }).click();
  await page.getByRole('listbox', { name: 'My share category' }).waitFor();
  await settle(page);
}

const PHONE: readonly Variant[] = ['390-light', '390-dark'];
const DARK: readonly Variant[] = ['390-dark', '1440-dark'];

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
  'checkpoint-3': [
    { name: 'home', path: '/' },
    { name: 'home-scrolled', path: '/', prepare: scrollPastHero, viewportOnly: true },
    { name: 'home-new', path: '/', scenario: 'empty' },
    { name: 'spending', path: '/spending' },
    { name: 'people', path: '/people' },
    {
      name: 'people-settle',
      path: '/people',
      prepare: async (page) => openSheet(page, 'Settle up with Kamal'),
      viewportOnly: true,
    },
    {
      name: 'people-add',
      path: '/people',
      prepare: async (page) => openSheet(page, 'Add person'),
      viewportOnly: true,
    },
    { name: 'plan', path: '/plan' },
    {
      name: 'plan-shared-bill',
      path: '/plan',
      prepare: async (page) => openSheet(page, 'Add shared bill'),
      viewportOnly: true,
    },
    { name: 'rules', path: '/rules' },
    { name: 'rules-undo', path: '/rules', prepare: confirmUndoRule, viewportOnly: true },
    { name: 'settings', path: '/settings' },
    { name: 'settings-device-token', path: '/settings', prepare: createDeviceToken },
    { name: 'settings-agent-token', path: '/settings', prepare: createAgentToken },
    { name: 'shortcut', path: '/settings/shortcut?device=0b3f1c2e-0010-4000-8000-000000000001' },
    {
      name: 'shortcut-heard',
      path: '/settings/shortcut?device=0b3f1c2e-0010-4000-8000-000000000001',
      prepare: hearTestSms,
    },
    { name: 'onboarding-accounts', path: '/onboarding?step=accounts', prepare: openAddAccount },
    { name: 'onboarding-shortcut', path: '/onboarding?step=shortcut' },
    { name: 'onboarding-import', path: '/onboarding?step=import' },
    { name: 'onboarding-agent', path: '/onboarding?step=agent' },
    { name: 'oauth-consent', path: '/oauth/consent?authorization_id=auth_7Kq2Lm9X' },
    { name: 'fast-add', path: '/', prepare: fastAdd, viewportOnly: true },
    { name: 'cash-account', path: CASH_ACCOUNT },
    { name: 'cash-count', path: CASH_ACCOUNT, prepare: countCash, viewportOnly: true },
    {
      name: 'questions-sold-something',
      path: `/questions?q=${MONEY_IN_QUESTION}`,
      prepare: async (page) => openSheet(page, 'Something else'),
      viewportOnly: true,
    },
    { name: 'questions-link-answered', path: `/questions?q=${ANSWERED_QUESTION}` },
  ],
  // UI run 3 (ux review follow-up). Shot twice: `before` on the base, `after` on build/ui-3.
  'ux-review/after-run-3': [
    { name: 'home', path: '/' },
    { name: 'home-new', path: '/', scenario: 'empty' },
    { name: 'home-failed', path: '/', scenario: 'error' },
    { name: 'card-account', path: CARD_ACCOUNT },
    {
      name: 'sheet',
      path: '/',
      prepare: async (page) => openSheet(page, 'Add a payment'),
      viewportOnly: true,
    },
    { name: 'settings-activity', path: '/settings', prepare: scrollToActivity, viewportOnly: true },
    { name: 'questions-answered', path: '/questions', prepare: answerFirstQuestion, viewportOnly: true },
    { name: 'people', path: '/people' },
    { name: 'onboarding-footer', path: '/onboarding?step=agent' },
    { name: 'import', path: '/import' },
    { name: 'import-unknown', path: '/import/0b3f1c2e-0007-4000-8000-0000000000ff' },
    { name: 'evidence', path: '/timeline?t=0b3f1c2e-0006-4000-8000-000000000012', viewportOnly: true },
    { name: 'error-screen', path: '/dev/broken' },
  ],
  // UI run 4 (design review 2): shot as `after` on build/ui-4.
  // Platform run 3: "Connect your iPhone" in Settings and onboarding, 390 px only. Shortcut v4: step 2
  // is "Turn it on" (iOS 27), with the iOS 26 automation unfolded in connect-ios26.
  'connect-iphone': [
    { name: 'connect', path: '/settings/shortcut', variants: PHONE },
    { name: 'connect-ios26', path: '/settings/shortcut', prepare: openIos26Steps, variants: PHONE },
    { name: 'connect-token-copied', path: '/settings/shortcut', prepare: addShortcut, variants: PHONE },
    {
      name: 'connect-copy-fallback',
      path: '/settings/shortcut',
      prepare: addShortcutWithoutClipboard,
      variants: PHONE,
    },
    { name: 'connect-heard', path: '/settings/shortcut', prepare: hearTestSms, variants: PHONE },
    { name: 'connect-manual', path: '/settings/shortcut', prepare: openManualSetup, variants: PHONE },
    { name: 'onboarding-connect', path: '/onboarding?step=shortcut', variants: PHONE },
  ],
  // Devices fix (D-056): Settings → Devices says which device the shortcut uses; the guide's step 1
  // names the device it sets up or makes.
  'devices-one-per-setup': [
    {
      name: 'settings-devices',
      path: '/settings',
      prepare: scrollToDevices,
      viewportOnly: true,
      variants: PHONE,
    },
    { name: 'connect-step-1', path: '/settings/shortcut', viewportOnly: true, variants: PHONE },
    // Linked from Settings → Set up the Shortcut to a device no shortcut has used: re-issue wording.
    {
      name: 'connect-step-1-reissue',
      path: '/settings/shortcut?device=0b3f1c2e-0010-4000-8000-000000000002',
      viewportOnly: true,
      variants: ['390-dark'],
    },
  ],
  'design-review': [
    { name: 'home', path: '/', variants: ['390-light', '1440-dark'] },
    { name: 'questions', path: '/questions', variants: ['390-light'] },
    { name: 'account-detail', path: COMBANK_ACCOUNT, variants: ['390-light', '390-dark'] },
    { name: 'account-detail-long-name', path: MMF_ACCOUNT, variants: ['390-light'] },
    { name: 'timeline', path: '/timeline', variants: ['390-light', '390-dark'] },
    { name: 'reference-sheet', path: INTEREST_ROW, viewportOnly: true, variants: ['390-light'] },
    {
      name: 'settings-activity',
      path: '/settings',
      prepare: scrollToActivity,
      viewportOnly: true,
      variants: ['390-light'],
    },
  ],
  // UI run 5 (design review 2 + review 3 checks). Home at 1440 is the real 900 px viewport.
  'design-review-2': [
    {
      name: 'bank-picker',
      path: '/settings',
      prepare: openBankPicker,
      viewportOnly: true,
      variants: ['390-light', '390-dark', '1440-dark'],
    },
    { name: 'home-demo', path: '/', scenario: 'demo', variants: ['390-dark'] },
    { name: 'home-demo-viewport', path: '/', scenario: 'demo', viewportOnly: true, variants: ['1440-dark'] },
    { name: 'home-setup-viewport', path: '/', viewportOnly: true, variants: ['1440-dark'] },
    { name: 'questions-grouped', path: '/questions', variants: ['390-light'] },
  ],
  // UI run 6: the shared primitives and the Deep forest dark palette (D-051, D-054, D-055).
  'ui-6': [
    { name: 'home', path: '/', variants: ['390-dark'] },
    {
      name: 'settings-devices',
      path: '/settings',
      prepare: scrollToDevices,
      viewportOnly: true,
      variants: ['390-dark'],
    },
    {
      name: 'select-open',
      path: '/timeline',
      prepare: openCategoryFilter,
      viewportOnly: true,
      variants: ['390-dark'],
    },
    {
      name: 'date-picker-open',
      path: '/timeline',
      prepare: openDatePicker,
      viewportOnly: true,
      variants: ['390-dark'],
    },
    {
      name: 'confirm-sheet',
      path: '/import',
      prepare: openImportConfirm,
      viewportOnly: true,
      variants: ['390-dark'],
    },
    {
      name: 'confirm-destructive-typed',
      // Without the demo toast the design page shows on load, which would cover the sheet's buttons.
      path: '/dev/design?toast=0',
      prepare: openTypedConfirm,
      viewportOnly: true,
      variants: ['390-dark'],
    },
  ],
  // Every screen in the dark palette at both widths, for looking at, not for committing.
  'ui-6-sweep': [
    { name: 'home', path: '/', variants: DARK },
    { name: 'questions', path: '/questions', variants: DARK },
    { name: 'timeline', path: '/timeline', variants: DARK },
    { name: 'spending', path: '/spending', variants: DARK },
    { name: 'plan', path: '/plan', variants: DARK },
    { name: 'people', path: '/people', variants: DARK },
    { name: 'rules', path: '/rules', variants: DARK },
    { name: 'import', path: '/import', variants: DARK },
    { name: 'settings', path: '/settings', variants: DARK },
    { name: 'onboarding', path: '/onboarding', scenario: 'empty', variants: DARK },
    { name: 'sign-in', path: '/sign-in', variants: DARK },
    {
      name: 'something-else',
      path: '/questions',
      prepare: openSomethingElse,
      viewportOnly: true,
      variants: DARK,
    },
    {
      name: 'select-in-sheet',
      path: '/plan',
      prepare: openSharedBillCategory,
      viewportOnly: true,
      variants: DARK,
    },
    {
      name: 'date-picker',
      path: '/timeline',
      prepare: openDatePicker,
      viewportOnly: true,
      variants: ['1440-dark'],
    },
    {
      name: 'confirm',
      path: '/import',
      prepare: openImportConfirm,
      viewportOnly: true,
      variants: ['1440-dark'],
    },
  ],
  final: [
    { name: 'timeline', path: '/timeline' },
    { name: 'timeline-no-match', path: '/timeline?q=zzzz' },
    { name: 'timeline-detail', path: '/timeline?t=0b3f1c2e-0006-4000-8000-000000000012', viewportOnly: true },
    { name: 'sign-in', path: '/sign-in' },
    { name: 'offline', path: '/offline' },
  ],
};

interface Shot {
  /** Appended to the file name ('before' / 'after'), or null. */
  label: string | null;
  screen: Screen;
  viewport: (typeof VIEWPORTS)[number];
  theme: (typeof THEMES)[number];
}

/** Counts requests in flight on a page (started minus finished or failed). */
function trackRequests(page: Page): { count: number } {
  const inflight = { count: 0 };
  page.on('request', () => {
    inflight.count += 1;
  });
  const done = (): void => {
    inflight.count = Math.max(0, inflight.count - 1);
  };
  page.on('requestfinished', done);
  page.on('requestfailed', done);
  return inflight;
}

/** Waits until nothing has been in flight for 500 ms, giving up quietly after 10 s. */
async function quietNetwork(
  page: Page,
  inflight: { count: number },
  waited = 0,
  quietFor = 0,
): Promise<void> {
  if (quietFor >= 500 || waited >= 10_000) return;
  await page.waitForTimeout(100);
  await quietNetwork(page, inflight, waited + 100, inflight.count === 0 ? quietFor + 100 : 0);
}

async function shoot(browser: Browser, base: string, checkpoint: string, shot: Shot): Promise<string> {
  const { screen, viewport, theme, label } = shot;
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
    const inflight = trackRequests(page);
    await page.goto(`${base}${screen.path}`, { waitUntil: 'networkidle' });
    await page.evaluate(async () => {
      await document.fonts.ready;
    });
    if (screen.prepare !== undefined) {
      await screen.prepare(page);
      // Let refreshes a prepare step triggered finish: closing the context mid-request aborts them.
      await quietNetwork(page, inflight);
    }
    // Grow the viewport to the content instead of a full-page capture, so fixed bars (tab bar,
    // toasts) sit where a person sees them: at the bottom of the screen, not mid-page.
    if (screen.viewportOnly !== true) {
      const height = await page.evaluate(() => document.documentElement.scrollHeight);
      await page.setViewportSize({ width: viewport.width, height: Math.max(viewport.height, height) });
    }
    await page.waitForTimeout(400);
    const name = label === null ? screen.name : `${screen.name}-${label}`;
    const file = `docs/screenshots/${checkpoint}/${name}-${viewport.width}-${theme}.png`;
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

function wantedVariant(screen: Screen, width: 390 | 1440, theme: 'light' | 'dark'): boolean {
  return screen.variants === undefined || screen.variants.includes(`${width}-${theme}`);
}

async function main(): Promise<void> {
  const [checkpoint = 'checkpoint-1', base = 'http://localhost:3217', only = '-', label] =
    process.argv.slice(2);
  const all = CHECKPOINTS[checkpoint];
  if (all === undefined) throw new Error(`unknown checkpoint ${checkpoint}`);
  // Optional comma-separated screen names: re-shoot just those.
  const wanted = only === '-' ? null : new Set(only.split(','));
  const screens = wanted === null ? all : all.filter((screen) => wanted.has(screen.name));
  const browser = await chromium.launch();
  try {
    const shots = screens.flatMap((screen) =>
      VIEWPORTS.flatMap((viewport) =>
        THEMES.map((theme): Shot => ({ screen, viewport, theme, label: label ?? null })),
      ).filter((shot) => wantedVariant(shot.screen, shot.viewport.width, shot.theme)),
    );
    await runSequentially(shots.map((shot) => async () => shoot(browser, base, checkpoint, shot)));
  } finally {
    await browser.close();
  }
}

// oxlint-disable-next-line node/no-top-level-await -- a bun entrypoint script; nothing ever require()s it
await main();
