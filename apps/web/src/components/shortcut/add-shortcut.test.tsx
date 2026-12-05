// @vitest-environment happy-dom
/**
 * "Add the Nett Shortcut" keeps keyboard and screen-reader users in place. The button they pressed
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
import type { GuideDevice } from '@/lib/shortcut/devices';
import { SHORTCUT_FILE_PATH, SHORTCUT_NAME } from '@/lib/shortcut/file';

type Created = ActionResult<CreatedSecret<DeviceView>>;

const TOKEN = 'nett_dev_SYNTHETICtokenForAddShortcutTest';
const NO_NAMES: readonly string[] = [];
const TYPED: GuideDevice = { id: '0b3f1c2e-0010-4000-8000-0000000000a2', name: 'iPhone 14 Pro' };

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

/** What the step says, as one line. */
function flatText(container: Element): string {
  return (container.textContent ?? '').replaceAll(/\s+/gu, ' ');
}

function renderAdd(result: Created, device: GuideDevice | null = null) {
  const createDevice = vi.fn<(name: unknown) => Promise<Created>>(async () => result);
  const reissueToken = vi.fn<(id: unknown) => Promise<Created>>(async () => result);
  const onCreated = vi.fn<(secret: CreatedSecret<DeviceView>) => void>();
  const { container } = render(
    <AddShortcut
      device={device}
      takenNames={NO_NAMES}
      onCreated={onCreated}
      createDevice={createDevice}
      reissueToken={reissueToken}
    />,
  );
  return {
    createDevice,
    reissueToken,
    onCreated,
    text: flatText(container),
    button: screen.getByRole('button', { name: 'Add the Nett Shortcut' }),
  };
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
    // The prompt names the Shortcut as the phone does (its installed name), not the product.
    expect(screen.getByText(/^Paste it when Shortcuts asks/u).textContent).toContain(
      `Paste it when Shortcuts asks for your ${SHORTCUT_NAME} device token.`,
    );
  });

  // One device per setup (D-056): the device Settings just made gets the shortcut's token.
  it('sets up the device its setup made: re-issues that device’s token and makes no new device', async () => {
    clipboard(false);
    vi.spyOn(globalThis.location, 'assign').mockImplementation(stayOnPage);
    const { createDevice, reissueToken, onCreated, text, button } = renderAdd(created(), TYPED);
    expect(text).toContain('Adds the Nett shortcut for iPhone 14 Pro and copies a new token for it');
    await userEvent.click(button);
    await screen.findByText('Token copied');
    expect([
      reissueToken.mock.calls,
      createDevice.mock.calls.length,
      onCreated.mock.calls.length,
    ]).toStrictEqual([[[TYPED.id]], 0, 1]);
  });

  // A shortcut used the device between the page loading and the tap: the server keeps its token
  // (conflict). Tapping again must not ask for the same refusal: it makes a new device instead.
  it('after a refusal to re-issue a device now in use, makes a new device on the next tap', async () => {
    clipboard(false);
    vi.spyOn(globalThis.location, 'assign').mockImplementation(stayOnPage);
    const reissueToken = vi.fn<(id: unknown) => Promise<Created>>(async () => ({
      ok: false,
      error: uiError('conflict'),
    }));
    const createDevice = vi.fn<(name: unknown) => Promise<Created>>(async () => created());
    const { container } = render(
      <AddShortcut
        device={TYPED}
        takenNames={NO_NAMES}
        onCreated={vi.fn<(secret: CreatedSecret<DeviceView>) => void>()}
        createDevice={createDevice}
        reissueToken={reissueToken}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Add the Nett Shortcut' }));
    await screen.findByRole('alert');
    expect(flatText(container)).toContain('Nett lists it under Devices as “iPhone”');
    await userEvent.click(screen.getByRole('button', { name: 'Add the Nett Shortcut' }));
    await screen.findByText('Token copied');
    expect([reissueToken.mock.calls, createDevice.mock.calls]).toStrictEqual([[[TYPED.id]], [['iPhone']]]);
  });

  it('keeps setting up the same device after any other refusal', async () => {
    clipboard(false);
    const { reissueToken, createDevice, button } = renderAdd(
      { ok: false, error: uiError('unexpected') },
      TYPED,
    );
    await userEvent.click(button);
    await screen.findByRole('alert');
    await userEvent.click(screen.getByRole('button', { name: 'Add the Nett Shortcut' }));
    await vi.waitFor(() => {
      expect(reissueToken).toHaveBeenCalledTimes(2);
    });
    expect(createDevice).not.toHaveBeenCalled();
  });

  it('names the new device when there is none to set up', () => {
    const { text } = renderAdd(created());
    expect(text).toContain('Nett lists it under Devices as “iPhone”');
  });

  it('when the token cannot be made, says why and puts focus back on the button', async () => {
    clipboard(false);
    const { button } = renderAdd({ ok: false, error: uiError('permission_denied') });
    await userEvent.click(button);
    await screen.findByRole('alert');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add the Nett Shortcut' }));
  });
});
