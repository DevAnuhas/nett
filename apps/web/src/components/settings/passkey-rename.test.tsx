// @vitest-environment happy-dom
/**
 * Rename a passkey (the iPhone app's rename, parity rule): Rename opens a sheet with the name, Save
 * sends the new one; a refusal stays in the sheet with its reason.
 */
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ActionResult } from '@/lib/data/result';
import { focusReturned } from '@/lib/testing/sheet';
import { PasskeyRename } from './passkey-rename';

const ID = '0b3f1c2e-0020-4000-8000-0000000000a1';

/** A desktop viewport (the side sheet), so the sheet renders without the phone drawer's gestures. */
function desktop(): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: true,
    media: query,
    addEventListener: vi.fn<() => void>(),
    removeEventListener: vi.fn<() => void>(),
  }));
}

function renamer(result: ActionResult<null>) {
  return vi.fn<(id: string, name: string) => Promise<ActionResult<null>>>(async () => result);
}

/** The text of everything that describes `control`, in order. */
function description(control: HTMLElement): (string | null | undefined)[] {
  return (control.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => document.querySelector(`[id="${id}"]`)?.textContent);
}

async function openAndType(name: string): Promise<void> {
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Rename passkey iPhone' }));
  const field = screen.getByRole('textbox', { name: 'Name' });
  await user.clear(field);
  await user.type(field, name);
  await act(async () => {
    await user.click(screen.getByRole('button', { name: 'Save' }));
  });
}

describe('<PasskeyRename>', () => {
  afterEach(async () => {
    cleanup();
    await focusReturned();
    vi.unstubAllGlobals();
  });

  it('opens on the passkey’s name and sends the new one', async () => {
    desktop();
    const onRename = renamer({ ok: true, data: null });
    render(<PasskeyRename id={ID} name="iPhone" onRename={onRename} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Rename passkey iPhone' }));
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveProperty('value', 'iPhone');
    cleanup();
    render(<PasskeyRename id={ID} name="iPhone" onRename={onRename} />);
    await openAndType('Work laptop');
    expect(onRename).toHaveBeenCalledWith(ID, 'Work laptop');
  });

  it('keeps the sheet open with the reason when the name is refused', async () => {
    desktop();
    const onRename = renamer({
      ok: false,
      error: {
        code: 'invalid_input',
        title: 'Check the details',
        message: 'Give the passkey a name of up to 120 characters.',
        retryable: false,
      },
    });
    render(<PasskeyRename id={ID} name="iPhone" onRename={onRename} />);
    await openAndType(' ');
    expect(screen.getByRole('alert').textContent).toBe('Give the passkey a name of up to 120 characters.');
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveProperty('value', ' ');
    // Read with the field, after its hint, so tabbing back to it says why.
    const described = description(screen.getByRole('textbox', { name: 'Name' }));
    expect(described).toStrictEqual([
      'Up to 120 characters.',
      'Give the passkey a name of up to 120 characters.',
    ]);
  });
});
