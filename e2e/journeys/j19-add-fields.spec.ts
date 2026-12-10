/**
 * J19: Add has the iPhone app's fields (D-072). A spend split in half with a person, under a
 * category and a project, on a day chosen in the calendar; money in that must say where it went;
 * and money in from the person, which squares them.
 */
import type { Page } from '@playwright/test';
import { addBankAccount, addPerson, expectToast, gotoApp, searchTimeline } from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';
import { signIn } from '../support/session.ts';

// DIAGNOSTIC, temporary (J19 mobile race), reverted before review. Page-scoped: each page keeps its
// own log of focus, selection and input events and numbered server actions, with the page's clock.
// Values are read only from the amount field (synthetic); no headers, URLs or cookies.
const RECORD = `(() => {
  const log = [];
  let actions = 0;
  const now = () => Math.round(performance.now());
  const tag = (el) => {
    if (!(el instanceof Element)) return el === document ? 'document' : '-';
    if (el.id === 'fast-add-text') return 'amount';
    const role = el.getAttribute('role');
    const label = el.getAttribute('aria-label');
    const text = el.tagName === 'BUTTON' ? (el.textContent || '').trim().slice(0, 16) : '';
    return el.tagName.toLowerCase() + (role ? '[' + role + ']' : '') + (label ? '"' + label.slice(0, 20) + '"' : text ? '"' + text + '"' : '');
  };
  const field = () => document.getElementById('fast-add-text');
  const readback = () => {
    const input = field();
    const id = input && input.getAttribute('aria-describedby');
    const node = id && document.getElementById(id);
    return node ? node.textContent : '';
  };
  const note = (type, target, extra) => {
    const input = field();
    log.push({ t: now(), type, target, extra, value: input ? input.value : null, readback: readback(), active: tag(document.activeElement) });
  };
  for (const type of ['focusin', 'focusout', 'select', 'beforeinput', 'input', 'change']) {
    document.addEventListener(type, (e) => {
      note(type, tag(e.target), (e.relatedTarget ? ' to ' + tag(e.relatedTarget) : '') + (e.inputType ? ' ' + e.inputType : ''));
    }, true);
  }
  document.addEventListener('click', (e) => {
    const button = e.target instanceof Element ? e.target.closest('button, [role="option"], [role="switch"]') : null;
    const named = button && (button.getAttribute('aria-label') || button.textContent || '');
    if (named && named.includes('Add a payment')) note('click', 'add', '');
    else if (button) note('click', tag(button), '');
  }, true);
  const fetch0 = window.fetch;
  window.fetch = function (input, init) {
    const headers = init && init.headers;
    const action = headers && (typeof headers.get === 'function' ? headers.get('next-action') : headers['Next-Action'] || headers['next-action']);
    if (!action) return fetch0.apply(this, arguments);
    const n = ++actions;
    note('action-start', '#' + n, '');
    return fetch0.apply(this, arguments).then(
      (response) => { note('action-end', '#' + n, ' ' + response.status); return response; },
      (error) => { note('action-error', '#' + n, ''); throw error; },
    );
  };
  // One line for the last Add sheet: from the click on Add a payment to now.
  window.j19Line = (label) => {
    let start = 0;
    log.forEach((row, index) => { if (row.type === 'click' && row.target === 'add') start = index; });
    const rows = log.slice(start);
    const t0 = rows.length > 0 ? rows[0].t : 0;
    let lastValue = null;
    let lastReadback = null;
    const changed = (row) => {
      const parts = [];
      if (row.value !== lastValue) parts.push(' v=' + JSON.stringify(row.value));
      if (row.readback !== lastReadback) parts.push(' rb=' + JSON.stringify(row.readback));
      lastValue = row.value;
      lastReadback = row.readback;
      return parts.join('');
    };
    const parts = rows.map((row) => '+' + (row.t - t0) + ' ' + row.type + '(' + row.target + row.extra + ')' + (row.type === 'beforeinput' || row.type === 'input' ? ' active=' + row.active : '') + changed(row));
    const input = field();
    return 'J19-DIAG ' + label + ' ' + parts.join(' | ') + ' | now v=' + JSON.stringify(input ? input.value : null) + ' readback=' + JSON.stringify(readback()) + ' active=' + tag(document.activeElement);
  };
  window.j19Full = () => log.map((row) => 'J19-DIAG FULL ' + JSON.stringify(row)).join('\\n') + '\\nJ19-DIAG FULL now readback=' + JSON.stringify(readback());
})();`;

/** DIAGNOSTIC: prints the last Add sheet's ordered events, with the repeat it is. */
async function printFill(page: Page, fill: string): Promise<void> {
  const line: unknown = await page.evaluate(
    `globalThis.j19Line(${JSON.stringify(`${fill} r=${test.info().repeatEachIndex}`)})`,
  );
  // oxlint-disable-next-line no-console -- DIAGNOSTIC, temporary: printed to the CI log
  console.log(typeof line === 'string' ? line : 'J19-DIAG no log');
}

/** DIAGNOSTIC: prints the failing page's whole log while it is still up. */
async function printFull(page: Page): Promise<void> {
  const full: unknown = await page
    .evaluate('globalThis.j19Full ? globalThis.j19Full() : "J19-DIAG FULL no log"')
    .catch(() => 'J19-DIAG FULL page gone');
  // oxlint-disable-next-line no-console -- DIAGNOSTIC, temporary: printed to the CI log
  console.log(`J19-DIAG FAILED r=${test.info().repeatEachIndex}\n${typeof full === 'string' ? full : ''}`);
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** "1 December 2026": the first of this month in Colombo, a new owner's zone (never in the future). */
function firstOfThisMonth(): string {
  const [year, month] = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Colombo',
    year: 'numeric',
    month: '2-digit',
  })
    .format(new Date())
    .split('-');
  return `1 ${MONTHS[Number(month) - 1] ?? ''} ${year ?? ''}`;
}

async function choose(page: Page, field: string, option: string): Promise<void> {
  await page.getByRole('dialog', { name: 'Add a payment' }).getByRole('combobox', { name: field }).click();
  await page.getByRole('option', { name: option, exact: true }).click();
}

async function openAdd(page: Page): Promise<void> {
  await gotoApp(page, '/');
  await page.getByRole('button', { name: 'Add a payment' }).first().click();
}

test('J19 Add: a split spend with a project and a day, money in, and a person paying back', async ({
  page,
  makeUser,
}) => {
  const user = await makeUser('j19');
  await page.addInitScript(RECORD);
  try {
    await signIn(page, user);
    await addBankAccount(page, { bank: 'ComBank', name: 'ComBank Savings', accountNumber: '8000000001' });
    await addPerson(page, 'Ama Perera');
    await gotoApp(page, '/plan');
    await page.getByRole('button', { name: 'Add project' }).click();
    await page.getByRole('textbox', { name: 'Project name' }).fill('J19 garden');
    await page.getByRole('button', { name: 'Add J19 garden' }).click();
    await expectToast(page, 'Added J19 garden');

    // A spend: each pays half, so your share needs a category before it can be added.
    await openAdd(page);
    const sheet = page.getByRole('dialog', { name: 'Add a payment' });
    const amount = sheet.getByRole('textbox', { name: 'Amount and what for' });
    // DIAGNOSTIC: the old order, as at 6761cfb1 and 2a3a3ebe: straight from typing to the Person pick.
    await amount.fill('850.01 j19 market');
    await choose(page, 'Person', 'Ama Perera');
    await expect(sheet).toContainText('Ama Perera owes you all of it.');
    await sheet.getByRole('switch', { name: 'Split it equally with Ama Perera' }).click();
    await expect(sheet).toContainText('You and Ama Perera each pay half.');
    await expect(sheet).toContainText('Pick a category for your share.');
    await printFill(page, 'fill1');
    await choose(page, 'Your share', 'Groceries');
    await choose(page, 'Project', 'J19 garden');
    await sheet.getByRole('combobox', { name: 'Date' }).click();
    await page.getByRole('button', { name: new RegExp(` ${firstOfThisMonth()}$`, 'u') }).click();
    await sheet.getByRole('button', { name: 'Add Rs 850.01 spend' }).click();
    await expectToast(page, 'Added Rs 850.01, j19 market');

    // Exactly half each; the odd cent stays with your share.
    const market = await searchTimeline(page, 'j19 market');
    await expect(market).toHaveCount(1);
    await market.first().click();
    const detail = page.getByRole('dialog').filter({ hasText: '425.01' });
    await expect(detail).toBeVisible();
    await expect(detail).toContainText('425.00');
    await gotoApp(page, '/people');
    await expect(page.getByRole('listitem').filter({ hasText: 'Ama Perera' })).toContainText('425.00');

    // Money in has no default place: it says so until one is picked.
    await openAdd(page);
    await sheet.getByRole('radio', { name: 'Money in' }).click();
    await sheet.getByRole('textbox', { name: 'Amount and what for' }).fill('2000 j19 refund');
    await expect(sheet.getByRole('textbox', { name: 'Amount and what for' })).toHaveAccessibleDescription(
      'Rs 2,000.00, j19 refund',
    );
    await printFill(page, 'fill2');
    await expect(sheet.getByRole('button', { name: 'Add Rs 2,000.00 money in' })).toBeDisabled();
    await expect(sheet).toContainText('Pick where the money went in.');
    await choose(page, 'Paid into', 'ComBank Savings');
    await expect(sheet.getByRole('combobox', { name: 'From' })).toContainText('Ask me later');
    await sheet.getByRole('button', { name: 'Add Rs 2,000.00 money in' }).click();
    await expectToast(page, 'Added Rs 2,000.00, j19 refund');
    await expect(await searchTimeline(page, 'j19 refund')).toHaveCount(1);

    // Money in from the person: they paid you back, and are square again.
    await openAdd(page);
    await sheet.getByRole('radio', { name: 'Money in' }).click();
    await sheet.getByRole('textbox', { name: 'Amount and what for' }).fill('425');
    await expect(sheet.getByRole('textbox', { name: 'Amount and what for' })).toHaveAccessibleDescription(
      'Rs 425.00',
    );
    await printFill(page, 'fill3');
    await choose(page, 'Paid into', 'Cash');
    await choose(page, 'Person', 'Ama Perera');
    await expect(sheet).toContainText('Ama Perera paid you back.');
    await expect(sheet.getByRole('combobox', { name: 'From' })).toHaveCount(0);
    await sheet.getByRole('button', { name: 'Add Rs 425.00 money in' }).click();
    await expectToast(page, 'Added Rs 425.00');
    await gotoApp(page, '/people');
    await expect(page.getByRole('listitem').filter({ hasText: 'Ama Perera' })).toContainText(
      /All square|settled|Rs 0\.00/iu,
    );
  } catch (error) {
    await printFull(page);
    throw error;
  }
});
