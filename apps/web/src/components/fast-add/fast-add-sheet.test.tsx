// @vitest-environment happy-dom
/**
 * The Add sheet, in both its layouts (the side sheet, and the phone drawer where J19 failed):
 * - it reads the typed amount back under the field ("Rs 850.01, j19 market"), which J19 waits for;
 * - once it understands an amount, a spend split in half with a person says "Pick a category for
 *   your share." and holds Add until one is picked;
 * - with no amount yet it says only how to start ("Start with the amount, like 850 lunch."): the
 *   amount is the first thing it needs.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
// oxlint-disable-next-line import/no-namespace -- spy on the already-loaded action without replacing its module
import * as actions from '@/lib/actions/picker';
import type { AddFormData } from '@/lib/data/types';
import { routerStub, withRouter } from '@/lib/testing/router';
import { finishClosing, focusReturned, stubViewport } from '@/lib/testing/sheet';
import { FastAddSheet } from './fast-add-sheet';

const SPLIT_HINT = 'Pick a category for your share.';

function noop(): void {
  // The sheet stays open here.
}

/** The lists the sheet loads when it opens: cash, one category, one person. */
function addForm(): { ok: true; data: AddFormData } {
  return {
    ok: true,
    data: {
      picker: {
        categories: [{ id: 'food', name: 'Groceries' }],
        incomeSources: [],
        people: [{ id: 'ama', name: 'Ama Perera' }],
        accounts: [{ id: 'cash', name: 'Cash', systemRole: 'cash_wallet', kind: 'cash', currency: 'LKR' }],
      },
      projects: [],
      today: '2026-12-04',
    },
  };
}

/** The two layouts the sheet has: a side sheet on wide screens, a bottom drawer (vaul) on phones. */
const LAYOUTS = [
  { layout: 'side sheet', wide: true },
  { layout: 'phone drawer', wide: false },
] as const;

async function openSheet(wide: boolean): Promise<void> {
  vi.spyOn(actions, 'addFormAction').mockResolvedValue(addForm());
  stubViewport(wide);
  await act(async () => {
    render(withRouter(routerStub(), <FastAddSheet open onOpenChange={noop} />));
  });
}

function type(text: string): void {
  fireEvent.change(screen.getByRole('textbox', { name: 'Amount and what for' }), { target: { value: text } });
}

/** Opens the picker named `field` and picks `option`, as a person does. */
async function choose(field: string, option: string): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByRole('combobox', { name: field }));
  });
  const choice = await screen.findByRole('option', { name: option });
  await act(async () => {
    fireEvent.click(choice);
  });
  // On a phone the picker is a drawer that closes with an animation.
  await finishClosing();
}

async function splitWithAma(): Promise<void> {
  await choose('Person', 'Ama Perera');
  await act(async () => {
    fireEvent.click(screen.getByRole('switch', { name: 'Split it equally with Ama Perera' }));
  });
}

function sheetText(): string {
  return screen.getByRole('dialog', { name: 'Add a payment' }).textContent;
}

describe.each(LAYOUTS)('the Add sheet in the $layout', ({ wide }) => {
  afterEach(async () => {
    cleanup();
    await focusReturned();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('reads the typed amount back under the field: what J19 waits for before it picks anything', async () => {
    await openSheet(wide);
    type('850.01 j19 market');
    expect(
      screen.getByRole('textbox', { name: 'Amount and what for', description: 'Rs 850.01, j19 market' }),
    ).toHaveProperty('value', '850.01 j19 market');
  });

  it('asks for a category for your share once it has an amount, and holds Add until then', async () => {
    await openSheet(wide);
    type('850.01 j19 market');
    await splitWithAma();
    expect(sheetText()).toContain('You and Ama Perera each pay half.');
    expect(sheetText()).toContain(SPLIT_HINT);
    expect(screen.getByRole('button', { name: 'Add Rs 850.01 spend' })).toHaveProperty('disabled', true);
  });

  it('drops the ask and lets Add through once your share has a category', async () => {
    await openSheet(wide);
    type('850.01 j19 market');
    await splitWithAma();
    await choose('Your share', 'Groceries');
    expect(sheetText()).not.toContain(SPLIT_HINT);
    expect(screen.getByRole('button', { name: 'Add Rs 850.01 spend' })).toHaveProperty('disabled', false);
  });

  it('with no amount yet, says only how to start: the amount comes first', async () => {
    await openSheet(wide);
    await splitWithAma();
    expect(sheetText()).toContain('Start with the amount, like 850 lunch.');
    expect(sheetText()).not.toContain(SPLIT_HINT);
    expect(screen.getByRole('button', { name: 'Add spend' })).toHaveProperty('disabled', true);
  });
});
