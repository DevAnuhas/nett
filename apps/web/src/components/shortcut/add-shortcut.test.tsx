// @vitest-environment happy-dom
/**
 * "Add the nett Shortcut" keeps keyboard and screen-reader users in place. The button they pressed
 * is disabled while the token is made and then removed, so without help focus falls to the page and
 * nothing says what happened. Focus goes to what comes next: the token to copy by hand, the link to
 * the shortcut, or back to the button after a refusal.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CreatedSecret, DeviceView } from '@nett/server/contracts.ts';
import type { ActionResult } from '@/lib/data/result';
import { uiError } from '@/lib/ui-error';
import { AddShortcut } from './add-shortcut';
import { SHORTCUT_FILE_PATH } from '@/lib/shortcut/file';

type Created = ActionResult<CreatedSecret<DeviceView>>;

const TOKEN = 'nett_dev_SYNTHETICtokenForAddShortcutTest';
const NO_NAMES: readonly string[] = [];

function created(): Created {
  return {
    ok: true,
    data: {
      item: {
        id: '0b3f1c2e-0010-4000-8000-0000000000a1',
        name: 'iPhone',
        tokenPrefix: 'nett_dev_SYNT',
        createdAt: '2026-12-03T10:00:00+05:30',
        lastUsedAt: null,
        revokedAt: null,
        smsCount: 0,
      },
      token: TOKEN,
    },
  };
}

/**
 * The browser's async clipboard, refusing every write or taking it. Like a browser, a write reads
 * each item's text first (the token's promise), then succeeds or is refused.
 */
function clipboard(refuse: boolean): void {
  const fake: Clipboard = Object.assign(new EventTarget(), {
    read: async (): Promise<ClipboardItem[]> => [],
    readText: async () => '',
    writeText: async () => {
      await Promise.resolve();
    },
    write: async (items: ClipboardItem[]) => {
      await Promise.all(items.map(async (item) => item.getType('text/plain')));
      if (refuse) throw new DOMException('Write permission denied', 'NotAllowedError');
    },
  });
  vi.spyOn(navigator, 'clipboard', 'get').mockReturnValue(fake);
}

/** The file download leaves the page where it is. */
function stayOnPage(): void {
  // Nothing to do: the test only checks what was asked for.
}

function renderAdd(result: Created) {
  const createDevice = vi.fn<(name: unknown) => Promise<Created>>(async () => result);
  const onCreated = vi.fn<(secret: CreatedSecret<DeviceView>) => void>();
  render(<AddShortcut takenNames={NO_NAMES} onCreated={onCreated} createDevice={createDevice} />);
  return { createDevice, button: screen.getByRole('button', { name: 'Add the nett Shortcut' }) };
}

describe('<AddShortcut>', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('when the clipboard refuses, moves focus to the copy-by-hand fallback and its instruction', async () => {
    clipboard(true);
    const { createDevice, button } = renderAdd(created());
    await userEvent.click(button);
    const title = await screen.findByText('Copy this token, then add the shortcut');
    expect(createDevice).toHaveBeenCalledWith('iPhone');
    expect(screen.getByRole('textbox', { name: 'Your token' })).toHaveProperty('value', TOKEN);
    expect(document.activeElement).toBe(title);
  });

  it('when the token is copied, moves focus to the link that opens the shortcut', async () => {
    clipboard(false);
    const assign = vi.spyOn(globalThis.location, 'assign').mockImplementation(stayOnPage);
    const { button } = renderAdd(created());
    await userEvent.click(button);
    await screen.findByText('Token copied');
    expect(assign).toHaveBeenCalledWith(SHORTCUT_FILE_PATH);
    expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Open the shortcut' }));
  });

  it('when the token cannot be made, says why and puts focus back on the button', async () => {
    clipboard(false);
    const { button } = renderAdd({ ok: false, error: uiError('permission_denied') });
    await userEvent.click(button);
    await screen.findByRole('alert');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add the nett Shortcut' }));
  });
});
