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

const BANK_LABELS = { ComBank: 'Commercial Bank of Ceylon', Sampath: 'Sampath Bank' } as const;

export async function addBankAccount(page: Page, account: BankAccountInput): Promise<void> {
  await page.goto('/onboarding');
  await page.waitForLoadState('networkidle');
  await page.getByRole('button', { name: 'Add account' }).first().click();
  // Native <select>: options are the parser plug-ins' display names.
  await page.getByRole('combobox', { name: 'Bank' }).selectOption({ label: BANK_LABELS[account.bank] });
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
  await page.goto('/people');
  await page.getByRole('button', { name: 'Add person' }).click();
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill(name);
  if (bankDescription !== undefined) {
    await page.getByRole('textbox', { name: 'Bank description contains' }).fill(bankDescription);
  }
  await page.getByRole('button', { name: 'Save person' }).click();
  await expect(page.getByText(name).first()).toBeVisible();
}

/** Uploads a statement and returns the result heading text. */
export async function importStatement(page: Page, filePath: string): Promise<string> {
  await page.goto('/import');
  // Wait for hydration: a file chosen before React attaches the input's handler is lost.
  await page.waitForLoadState('networkidle');
  await page.getByLabel('Statement file').setInputFiles(filePath);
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
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Add device' }).click();
  await page.getByRole('textbox', { name: 'Device name' }).fill(deviceName);
  await page.getByRole('button', { name: 'Create device token' }).click();
  return readSecret(page, 'Device token');
}

export async function createAgentToken(
  page: Page,
  tokenName: string,
  scope: 'Read only' | 'Read and write',
): Promise<string> {
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Create agent token' }).click();
  await page.getByRole('textbox', { name: 'Token name' }).fill(tokenName);
  await page.getByRole('radio', { name: scope }).check();
  await page.getByRole('button', { name: 'Create token' }).click();
  return readSecret(page, 'Agent token');
}

export async function revokeAgentToken(page: Page, tokenName: string): Promise<void> {
  await page.goto('/settings');
  await page.getByRole('button', { name: `Revoke ${tokenName}` }).click();
  // Revoking asks for confirmation (every action reversible or confirmable).
  const confirm = page.getByRole('button', { name: /^Revoke$/u });
  if (await confirm.isVisible()) await confirm.click();
  await expect(page.getByRole('button', { name: `Revoke ${tokenName}` })).toHaveCount(0);
}

/** Answers the open question whose prompt contains `subject` with the option named `optionLabel`. */
export async function answerQuestion(
  page: Page,
  subject: string | RegExp,
  optionLabel: string,
): Promise<void> {
  await page.goto('/questions');
  const card = page.getByRole('article').filter({ hasText: subject }).first();
  await expect(card).toBeVisible({ timeout: 30_000 });
  await card.getByRole('button', { name: optionLabel }).click();
}

/** Opens the timeline filtered by a search term and returns the visible line items. */
export async function searchTimeline(page: Page, term: string): Promise<Locator> {
  await page.goto(`/timeline?q=${encodeURIComponent(term)}`);
  return page.getByRole('main').getByRole('listitem');
}
