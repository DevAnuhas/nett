/**
 * J16: Start over. It says what each line it deletes holds, takes the first day Nett counts from
 * afterwards, and after typing "start over" the ledger is empty and setup begins again from that day,
 * while the phone and the agent keep working and the activity log shows the reset. A fourth reset in
 * an hour is refused with the wait, as the app refuses it.
 */
import type { Page } from '@playwright/test';
import { SHORTCUT_TEST_ALERT } from '../../packages/core/src/parsers/shortcut.ts';
import { scenarioPath } from '../../scripts/lib/scenarios/load.ts';
import {
  addScenarioBanks,
  createAgentToken,
  createDeviceToken,
  expectToast,
  gotoApp,
  importStatement,
  searchTimeline,
} from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';
import { nowInColombo, postSms } from '../support/ingest.ts';
import { field } from '../support/data.ts';
import { callTool } from '../support/mcp.ts';
import { signIn } from '../support/session.ts';
import { startOver } from '../support/track-from.ts';

/** The first day Nett counts after the reset: not the first of this month, so the pick shows. */
const DAY = '2026-11-01';

test('J16 start over empties the ledger and keeps the phone, the agent and the log', async ({
  page,
  makeUser,
}) => {
  const user = await makeUser('j16');
  await signIn(page, user);
  await addScenarioBanks(page);
  expect(await importStatement(page, scenarioPath('two-bank-nov-2026', 'combank.csv'))).toBe(
    'Reconciled to the cent',
  );
  await expect(await searchTimeline(page, 'K PERERA')).toHaveCount(1);
  const agent = await createAgentToken(page, 'j16 agent', 'Read only');
  const phone = await createDeviceToken(page, 'j16 phone');

  await gotoApp(page, '/settings');
  const section = page.getByRole('region', { name: 'Start over' });
  const deletes = section.getByRole('list', { name: 'Deletes' });
  // What each line holds today: the statement's transactions, counted as things.
  await expect(deletes.getByRole('listitem').filter({ hasText: 'Every transaction' })).toContainText(
    /^Every transaction[\d,]+ transactions?$/u,
  );
  await expect(section.getByRole('list', { name: 'Keeps' })).toContainText(
    'Phones that forward SMS, with their tokens',
  );
  const consequence = await startOver(page, DAY);
  expect(consequence).toMatch(/Then Nett counts from 1 Nov(?: 2026)? and you set it up again\.$/u);
  await page.waitForURL((url) => url.pathname === '/onboarding');
  // Setup begins again from the day picked.
  await expect(page.getByText(/^Nett starts counting from 1 Nov(?: 2026)?$/iu).first()).toBeVisible();

  // The ledger is empty.
  await expect(await searchTimeline(page, 'K PERERA')).toHaveCount(0);
  // The agent token still reads Nett, and the phone's token is still accepted.
  const balances = await callTool(agent, 'get_balances');
  expect([
    balances.response.status,
    balances.isError,
    Array.isArray(field(balances.data, 'accounts')),
  ]).toStrictEqual([200, false, true]);
  const alert = await postSms(phone, {
    text: SHORTCUT_TEST_ALERT,
    sender: 'COMBANK',
    received_at: nowInColombo(),
  });
  expect(alert.status).toBe(202);
  // The activity log shows the reset.
  await gotoApp(page, '/settings');
  const log = page.getByRole('region', { name: 'Activity log' });
  await expect(log.locator('[data-action="workspace.reset"]').first()).toBeVisible();
});

// DIAGNOSTIC, temporary (J16 mobile race), reverted before review. Page-scoped: each page keeps its
// own log, on the page's clock, of its overlays (name, data-state, hidden by aria-hidden or inert),
// body pointer-events, how many switches are on (the AI switch turns off when a refresh lands), clicks,
// focus, Escape, numbered server actions, RSC fetches and passkey list fetches, history changes
// (pathname only), every section's height change, and the Start over button's place at each press and
// release. No headers, cookies, query strings or field values.
const RECORD = `(() => {
  const log = [];
  let actions = 0;
  let rscs = 0;
  let lists = 0;
  let last = '';
  const now = () => Math.round(performance.now());
  const note = (type, detail) => { log.push({ t: now(), type, detail }); };
  const describe = (el) => {
    if (!(el instanceof Element)) return el === document ? 'document' : '-';
    const role = el.getAttribute('role');
    const label = el.getAttribute('aria-label');
    const text = el.tagName === 'BUTTON' ? (el.textContent || '').trim().slice(0, 24) : '';
    const sheet = el.closest('[role="dialog"], [role="alertdialog"]');
    return el.tagName.toLowerCase() + (role ? '[' + role + ']' : '') + (label ? '"' + label.slice(0, 24) + '"' : text ? '"' + text + '"' : '') + (sheet ? ' in ' + name(sheet) : '');
  };
  const name = (el) => {
    const id = el.getAttribute('aria-labelledby');
    const node = id && document.getElementById(id);
    return node ? (node.textContent || '').trim().slice(0, 24) : '?';
  };
  const look = () => {
    const overlays = [...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')].map((el) =>
      name(el) + ':' + (el.getAttribute('data-state') || '-') + (el.closest('[aria-hidden="true"], [inert]') ? ':HIDDEN' : ''));
    const on = document.querySelectorAll('[role="switch"][aria-checked="true"]').length;
    const pe = document.body ? document.body.style.pointerEvents || '-' : '-';
    const snap = '[' + overlays.join(', ') + '] pe=' + pe + ' on=' + on + ' ' + location.pathname;
    if (snap !== last) { last = snap; note('ui', snap); }
  };
  new MutationObserver(look).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-state', 'aria-hidden', 'inert', 'style', 'role', 'aria-checked'] });
  // Where the Start over button is on screen, and the pointer, at each press, release and click.
  const startOver = () => {
    const section = document.getElementById('start-over');
    const button = section && [...section.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === 'Start over');
    if (!button) return 'button none';
    const box = button.getBoundingClientRect();
    return 'button y=' + Math.round(box.top) + '..' + Math.round(box.bottom) + ' scroll=' + Math.round(scrollY);
  };
  for (const type of ['pointerdown', 'pointerup', 'click', 'focusin']) {
    document.addEventListener(type, (e) => {
      const at = type === 'focusin' ? '' : ' at y=' + Math.round(e.clientY) + ', ' + startOver();
      note(type, describe(e.target) + at);
    }, true);
  }
  // Every section's height: a change after the first measure is logged with where the button went.
  const heights = new Map();
  const watched = new WeakSet();
  const resize = new ResizeObserver((entries) => {
    for (const entry of entries) {
      const id = entry.target.id;
      const height = Math.round(entry.contentRect.height);
      const before = heights.get(id);
      heights.set(id, height);
      if (before !== undefined && before !== height) note('resize', id + ' ' + before + '->' + height + ', ' + startOver());
    }
  });
  const watch = () => {
    for (const section of document.querySelectorAll('section[id]')) {
      if (!watched.has(section)) { watched.add(section); resize.observe(section); }
    }
  };
  new MutationObserver(watch).observe(document, { subtree: true, childList: true });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') note('escape', describe(e.target)); }, true);
  const fetch0 = window.fetch;
  window.fetch = function (input, init) {
    const headers = init && init.headers;
    const get = (key) => !headers ? null : typeof headers.get === 'function' ? headers.get(key) : headers[key];
    let path = '';
    try { path = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href).pathname; } catch {}
    const kind = get('next-action') || get('Next-Action') ? 'action#' + ++actions : get('rsc') || get('RSC') ? 'rsc#' + ++rscs : path.endsWith('/passkeys') ? 'passkeys#' + ++lists : null;
    if (!kind) return fetch0.apply(this, arguments);
    note(kind, 'start');
    return fetch0.apply(this, arguments).then(
      (response) => { note(kind, 'headers ' + response.status); return response; },
      (error) => { note(kind, 'error'); throw error; },
    );
  };
  for (const method of ['pushState', 'replaceState']) {
    const original = history[method];
    history[method] = function () { const result = original.apply(this, arguments); note(method, location.pathname); return result; };
  }
  window.addEventListener('pagehide', () => { note('pagehide', ''); });
  window.j16 = { mark: (label) => { note('mark', label); }, dump: () => log };
})();`;

interface Row {
  t: number;
  type: string;
  detail: string;
}

function isRow(value: unknown): value is Row {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof Reflect.get(value, 't') === 'number' &&
    typeof Reflect.get(value, 'type') === 'string' &&
    typeof Reflect.get(value, 'detail') === 'string'
  );
}

async function mark(page: Page, label: string): Promise<void> {
  await page.evaluate(`window.j16 && window.j16.mark(${JSON.stringify(label)})`);
}

/** This page's log as one line, times from the click on Start over (or the page's first event). */
async function harvest(page: Page, label: string): Promise<string> {
  const dumped: unknown = await page.evaluate('window.j16 ? window.j16.dump() : []');
  const rows = Array.isArray(dumped) ? dumped.filter((row) => isRow(row)) : [];
  const zero =
    rows.find((row) => row.type === 'mark' && row.detail === 'click start over')?.t ?? rows[0]?.t ?? 0;
  return `${label}: ${rows.map((row) => `${row.t - zero} ${row.type}${row.detail === '' ? '' : ` ${row.detail}`}`).join(' ; ')}`;
}

/** startOver (support/track-from.ts) with marks, harvesting the page's log once the sheet is there or not. */
async function startOverRecorded(page: Page, label: string, lines: string[]): Promise<void> {
  await gotoApp(page, '/settings');
  await mark(page, 'hydrated');
  const section = page.getByRole('region', { name: 'Start over' });
  await mark(page, 'click start over');
  await section.getByRole('button', { name: 'Start over' }).click();
  await mark(page, 'clicked');
  const dialog = page.getByRole('alertdialog', { name: 'Start over?' });
  const confirm = dialog.getByRole('button', { name: 'Delete everything and start over' });
  try {
    await expect(confirm).toBeDisabled();
  } finally {
    lines.push(await harvest(page, label));
  }
  await dialog.getByRole('textbox', { name: /to confirm$/u }).fill('start over');
  await confirm.click();
}

test('J16 refuses a fourth start over in an hour, saying when to try again', async ({
  page,
  makeUser,
}, testInfo) => {
  const user = await makeUser('j16-limit');
  await page.addInitScript(RECORD);
  const lines: string[] = [];
  const run = `r${testInfo.repeatEachIndex}`;
  try {
    await signIn(page, user);
    for (let reset = 0; reset < 3; reset += 1) {
      // oxlint-disable-next-line no-await-in-loop -- one reset after another, as a person would
      await startOverRecorded(page, `${run} i${reset + 1}`, lines);
      // oxlint-disable-next-line no-await-in-loop -- each lands in setup before the next
      await page.waitForURL((url) => url.pathname === '/onboarding');
    }
    await startOverRecorded(page, `${run} i4`, lines);
  } catch (error) {
    process.stdout.write(`J16DIAG FAIL ${run}\n${lines.map((line) => `J16DIAG ${line}`).join('\n')}\n`);
    throw error;
  }
  process.stdout.write(`${lines.map((line) => `J16DIAG ok ${line}`).join('\n')}\n`);
  await expectToast(page, /^You started over 3 times in the last hour\. Try again in \d+ minutes?\.$/u);
  // Refused: still in Settings, and the activity log says so.
  expect(new URL(page.url()).pathname).toBe('/settings');
  await gotoApp(page, '/settings');
  const log = page.getByRole('region', { name: 'Activity log' });
  await expect(log.locator('[data-action="web.start_over"]').filter({ hasText: 'Refused' })).toHaveCount(1);
});
