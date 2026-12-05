/**
 * UI flows shared by the journeys. Selectors are the accessible names pinned in the UI brief
 * (contract between the web app and these tests): roles + names, never CSS or test ids.
 */
import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

export interface BankAccountInput {
  bank: 'ComBank' | 'Sampath';
  name: string;
  accountNumber: string;
  cardEnding?: string;
}

/** Navigates and waits until React has hydrated (the app sets html[data-hydrated]); before that, input can be lost. */
export async function gotoApp(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await page.locator('html[data-hydrated="true"]').waitFor({ timeout: 30_000 });
}

/** sonner's notifications region: the toasts on screen, one list item each. */
function toastList(page: Page): Locator {
  return page.getByRole('region', { name: /^Notifications/u }).getByRole('listitem');
}

/**
 * How long a swiped toast may take to leave. sonner animates a swipe out in 0.2 s; a toast still up
 * after this was not swiped away, and would otherwise sit out its 4 s or 10 s (an action toast) and
 * close by itself, which is how J13 spent half its budget on WebKit (4 Dec).
 */
const SWIPED_OUT_MS = 2000;

/**
 * How long reaching a toast may take (hovering it, measuring it, reading its swipe state). Every
 * step on the toast is bounded: a toast that closed by itself meanwhile must never hold the test.
 */
const REACH_TOAST_MS = 10_000;

/**
 * Runs `gesture` with text selection off on the page, after clearing any selection. A finger swiping
 * a toast selects nothing, but a mouse drag does: on WebKit it selected the page text under J13's
 * toasts, and sonner ignores every swipe move while any text is selected.
 */
async function withoutTextSelection(page: Page, gesture: () => Promise<void>): Promise<void> {
  const styleId = 'e2e-no-text-selection';
  await page.evaluate((id) => {
    const style = document.createElement('style');
    style.id = id;
    style.textContent = '* { -webkit-user-select: none !important; user-select: none !important; }';
    document.head.append(style);
    document.getSelection()?.removeAllRanges();
  }, styleId);
  try {
    await gesture();
  } finally {
    await page.evaluate((id) => {
      document.querySelector(`style#${id}`)?.remove();
    }, styleId);
  }
}

/**
 * Clears a toast, as a person does on a phone: swipes it away to the right, then takes the pointer
 * off the toasts, and waits until it has gone.
 * - The swipe starts near the toast's left edge (an Undo or View button sits on its right) and
 *   travels past sonner's 45 px threshold; a bottom-right toaster dismisses to the right. Hovering
 *   first spreads a stack of toasts out and waits for this one to be still, so the swipe lands on it.
 * - sonner locks a swipe's direction in React state on its first move and counts moves only after
 *   that render, so a busy page can miss a quick swipe. The pointer nudges until sonner shows it
 *   counted one (`data-swiped`), then finishes the swipe.
 * - The goal is the toast gone, by the swipe or by itself. A plain toast closes on its own after 4 s
 *   (an action toast after 10 s), so it can go while the swipe is still being set up: on J15's
 *   mobile run (5 Dec) hovering took 4.3 s, the toast closed, and measuring it then waited for it
 *   until the test timed out. If a step fails and the toast is already gone, it is cleared; if it
 *   fails with the toast still up, the failure stands.
 */
async function clearToast(page: Page, toast: Locator): Promise<void> {
  try {
    await swipeAway(page, toast);
  } catch (error) {
    if (!(await toast.isHidden())) throw error;
  }
  await page.mouse.move(0, 0);
  await expect(toast).toBeHidden({ timeout: SWIPED_OUT_MS });
}

/** The swipe itself, every step bounded (see `clearToast`). The pointer is always released. */
async function swipeAway(page: Page, toast: Locator): Promise<void> {
  await toast.hover({ timeout: REACH_TOAST_MS });
  const box = await toast.boundingBox({ timeout: REACH_TOAST_MS });
  if (box === null) throw new Error('the toast to clear is not on screen');
  const y = box.y + box.height / 2;
  const x = box.x + 8;
  await page.mouse.move(x, y);
  await withoutTextSelection(page, async () => {
    await page.mouse.down();
    try {
      await expect(toast).toHaveAttribute('data-swiping', 'true');
      let nudge = 0;
      await expect
        .poll(async () => {
          nudge = nudge === 10 ? 14 : 10;
          await page.mouse.move(x + nudge, y);
          return toast.evaluate((element) => element.dataset.swiped, undefined, {
            timeout: REACH_TOAST_MS,
          });
        })
        .toBe('true');
      await page.mouse.move(x + 160, y, { steps: 4 });
    } finally {
      await page.mouse.up();
    }
  });
}

/**
 * Waits for the toast a save shows once the server has answered: navigating before then aborts the
 * in-flight server action (a full page load cancels its request), so the save may never happen.
 *
 * Then clears it (`clearToast`), unless `keep` (the journey presses the toast's own Undo or View
 * next, or reads more of it). A toast left up covers what is under it, and on a phone the toasts sit over the bottom
 * of the page, where the next button often is. Waiting one out is no answer: sonner pauses a toast
 * while a pointer is over the stack, and Playwright moves its pointer there again on every click it
 * retries, so a tap under a toast was intercepted until the test timed out (J22 on mobile, 4 Dec).
 */
export async function expectToast(
  page: Page,
  text: string | RegExp,
  options: { keep?: boolean } = {},
): Promise<void> {
  const toast = toastList(page)
    .filter({ has: page.getByText(text) })
    .first();
  await expect(toast).toBeVisible({ timeout: 30_000 });
  if (options.keep !== true) await clearToast(page, toast);
}

/**
 * The toast that says `text`, in sonner's notifications region. Several can be up at once (three
 * show), so a journey picks its toast by what it says before pressing its Undo or View.
 */
export function toastSaying(page: Page, text: string | RegExp): Locator {
  return toastList(page).filter({ hasText: text });
}

const BANK_LABELS = { ComBank: 'Commercial Bank of Ceylon', Sampath: 'Sampath Bank' } as const;

export async function addBankAccount(page: Page, account: BankAccountInput): Promise<void> {
  await gotoApp(page, '/onboarding');
  await page.getByRole('button', { name: 'Add account' }).first().click();
  // The searchable bank picker (contracts-5 §C): open it, filter, choose the institution by name.
  await page.getByRole('combobox', { name: 'Bank' }).click();
  await page.getByRole('searchbox', { name: 'Search banks' }).fill(BANK_LABELS[account.bank]);
  await page.getByRole('option', { name: new RegExp(`^${BANK_LABELS[account.bank]}`, 'u') }).click();
  await page.getByRole('textbox', { name: 'Account name' }).fill(account.name);
  await page.getByRole('textbox', { name: 'Account number' }).fill(account.accountNumber);
  if (account.cardEnding !== undefined) {
    await page.getByRole('textbox', { name: 'Card ending' }).fill(account.cardEnding);
  }
  await page.getByRole('button', { name: 'Save account' }).click();
  await expect(page.getByText(account.name).first()).toBeVisible();
}

/** The two banks every scenario uses (scenarios README: "Ledger setup assumed"). */
export async function addScenarioBanks(page: Page): Promise<void> {
  await addBankAccount(page, {
    bank: 'ComBank',
    name: 'ComBank Savings',
    accountNumber: '8000000001',
    cardEnding: '1234',
  });
  await addBankAccount(page, { bank: 'Sampath', name: 'Sampath Savings', accountNumber: '100000000001' });
}

export async function addPerson(page: Page, name: string, bankDescription?: string): Promise<void> {
  await gotoApp(page, '/people');
  await page.getByRole('button', { name: 'Add person' }).click();
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill(name);
  if (bankDescription !== undefined) {
    await page.getByRole('textbox', { name: 'Bank description contains' }).fill(bankDescription);
  }
  await page.getByRole('button', { name: 'Save person' }).click();
  await expect(page.getByText(name).first()).toBeVisible();
}

/** Uploads a statement, confirms the import, and returns the result heading text. */
export async function importStatement(page: Page, filePath: string): Promise<string> {
  await gotoApp(page, '/import');
  // The input stays disabled until its own component hydrates, which can be after the root marker
  // (it streams in later). setInputFiles, unlike click/fill, does not wait for enabled: wait here.
  const input = page.getByLabel('Statement file');
  await expect(input).toBeEnabled({ timeout: 30_000 });
  await input.setInputFiles(filePath);
  // An import cannot be taken back, so the app names the file and asks first (UI run 6).
  const confirm = page.getByRole('alertdialog', { name: 'Import this statement?' });
  await confirm.getByRole('button', { name: 'Import statement', exact: true }).click();
  const heading = page.getByRole('heading', { name: /^(?:Reconciled to the cent|Held:)/u });
  await expect(heading).toBeVisible({ timeout: 60_000 });
  return (await heading.textContent()) ?? '';
}

async function readSecret(page: Page, label: string): Promise<string> {
  const box = page.getByRole('textbox', { name: label });
  await expect(box).toBeVisible();
  const value = await box.inputValue();
  expect(value.length).toBeGreaterThan(20);
  return value;
}

export async function createDeviceToken(page: Page, deviceName: string): Promise<string> {
  await gotoApp(page, '/settings');
  await page.getByRole('button', { name: 'Add device' }).click();
  await page.getByRole('textbox', { name: 'Device name' }).fill(deviceName);
  await page.getByRole('button', { name: 'Create device token' }).click();
  return readSecret(page, 'Device token');
}

/** When a new agent token stops working: Settings' "Expires" choices (Never unless chosen). */
export type TokenExpiryChoice = 'Never' | 'After 30 days' | 'After 90 days' | 'After a year';

export async function createAgentToken(
  page: Page,
  tokenName: string,
  scope: 'Read only' | 'Read and write',
  expires?: TokenExpiryChoice,
): Promise<string> {
  await gotoApp(page, '/settings');
  await page.getByRole('button', { name: 'Create agent token' }).click();
  await page.getByRole('textbox', { name: 'Token name' }).fill(tokenName);
  await page.getByRole('radio', { name: scope }).check();
  if (expires !== undefined) {
    await page.getByRole('combobox', { name: 'Expires' }).click();
    await page.getByRole('option', { name: expires, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Create token' }).click();
  return readSecret(page, 'Agent token');
}

/**
 * Clicks a destructive button and confirms it. The app's confirmation dialog repeats the trigger's
 * accessible name on its action button, so the confirm is found inside the alertdialog.
 */
export async function clickAndConfirm(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name, exact: true }).first().click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name, exact: true }).click();
  await expect(dialog).toBeHidden();
}

export async function revokeAgentToken(page: Page, tokenName: string): Promise<void> {
  await gotoApp(page, '/settings');
  await clickAndConfirm(page, `Revoke ${tokenName}`);
  await expect(page.getByRole('button', { name: `Revoke ${tokenName}`, exact: true })).toHaveCount(0);
}

/**
 * Questions are a stack: only the top card is on screen. Skips (as a person would) until the card
 * about `subject` is on top, and returns it.
 */
export async function questionOnTop(page: Page, subject: string | RegExp): Promise<Locator> {
  await gotoApp(page, '/questions');
  for (let i = 0; i < 40; i += 1) {
    // Group cards are articles too (contracts-5 §C); the one-at-a-time stack has its own region.
    const top = page.getByRole('region', { name: 'One at a time' }).getByRole('article').first();
    await expect(top).toBeVisible();
    const text = (await top.textContent()) ?? '';
    if (typeof subject === 'string' ? text.includes(subject) : subject.test(text)) return top;
    await page.getByRole('button', { name: 'Skip for now' }).click();
  }
  throw new Error(`no open question about ${String(subject)}`);
}

/** Opens a money place's detail from Home (rows are links named after the place). */
export async function openAccount(page: Page, name: string): Promise<void> {
  await gotoApp(page, '/');
  await page
    .getByRole('link', { name: new RegExp(`^${name}`, 'u') })
    .first()
    .click();
}

/** Answers the open question whose prompt contains `subject` with the option named `optionLabel`. */
export async function answerQuestion(
  page: Page,
  subject: string | RegExp,
  optionLabel: string,
): Promise<void> {
  await gotoApp(page, '/questions');
  const card = page.getByRole('article').filter({ hasText: subject }).first();
  await expect(card).toBeVisible({ timeout: 30_000 });
  await card.getByRole('button', { name: optionLabel }).click();
}

/**
 * Opens the timeline filtered by a search term and returns the visible line items. The timeline
 * leaves void transactions out unless asked for them: pass `state: 'void'` to list only those.
 */
export async function searchTimeline(page: Page, term: string, state?: 'void'): Promise<Locator> {
  const filter = state === undefined ? '' : `&state=${state}`;
  await gotoApp(page, `/timeline?q=${encodeURIComponent(term)}${filter}`);
  return page.getByRole('main').getByRole('listitem');
}

/**
 * Makes the page's clipboard refuse writes, as iOS Safari may, so "Add the Nett Shortcut" shows
 * its token to copy by hand (and opens no file). Works the same in Chromium and WebKit.
 */
export async function refuseClipboardWrites(page: Page): Promise<void> {
  await page.evaluate(() => {
    // The guide copies with clipboard.write (a ClipboardItem); a refusal shows the token instead.
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        write: async (): Promise<never> => {
          throw new DOMException('Write permission denied', 'NotAllowedError');
        },
      },
    });
  });
}

/** The active devices listed in Settings → Devices, one list item each. */
export async function settingsDevices(page: Page): Promise<Locator> {
  await gotoApp(page, '/settings');
  return page.getByRole('region', { name: 'Devices', exact: true }).getByRole('listitem');
}
