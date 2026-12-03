/**
 * "Connect your iPhone" (docs/shortcut.md): the pure parts of Add the nett Shortcut and Send a
 * test. Kept free of React and the DOM so every rule is unit tested.
 */
import { SHORTCUT_TEST_ALERT } from '@nett/core/parsers/shortcut.ts';
import type { CreatedSecret, DeviceView } from '@nett/server/contracts.ts';
import type { ActionResult } from '@/lib/data/result';
import { SHORTCUT_NAME } from './file';

export const DEFAULT_DEVICE_NAME = 'iPhone';

/** "iPhone", or "iPhone 2", "iPhone 3", … when that name is taken (case-insensitively). */
export function nextDeviceName(taken: readonly string[], base = DEFAULT_DEVICE_NAME): string {
  const names = new Set(taken.map((n) => n.trim().toLowerCase()));
  if (!names.has(base.toLowerCase())) return base;
  let n = 2;
  while (names.has(`${base} ${n}`.toLowerCase())) n += 1;
  return `${base} ${n}`;
}

/** Runs the installed shortcut with the test alert as its text input. */
export function testAlertLink(alert: string = SHORTCUT_TEST_ALERT): string {
  const query = new URLSearchParams({ name: SHORTCUT_NAME, input: 'text', text: alert });
  return `shortcuts://run-shortcut?${query.toString().replaceAll('+', '%20')}`;
}

/** The new device's token, or a rejection when the device could not be created. */
export async function tokenOf(creating: Promise<ActionResult<CreatedSecret<DeviceView>>>): Promise<string> {
  const result = await creating;
  if (!result.ok) throw new Error(result.error.code);
  return result.data.token;
}

/** The async clipboard and ClipboardItem, injected so tests can stand in for the browser's. */
export interface ClipboardEnv<Item> {
  clipboard?: { write: (items: Item[]) => Promise<void> };
  ClipboardItem?: new (items: Record<string, Promise<Blob>>) => Item;
}

async function asTextBlob(token: Promise<string>): Promise<Blob> {
  return new Blob([await token], { type: 'text/plain' });
}

/**
 * Copies a token that does not exist yet. iOS Safari only lets a page write the clipboard inside
 * the tap, and a write after an awaited server action silently fails, so the write starts here,
 * synchronously, with a ClipboardItem holding the promise of the token. Resolves true once the
 * token is on the clipboard, false when the browser refuses or cannot (the caller shows it instead).
 *
 * The token is always waited for, even when nothing reads it (no clipboard, or a browser that
 * refuses before reading): a token that never came is the caller's to show, never an unhandled
 * rejection.
 */
export async function copyWhenReady<Item>(token: Promise<string>, env: ClipboardEnv<Item>): Promise<boolean> {
  const { clipboard, ClipboardItem: MakeItem } = env;
  if (clipboard === undefined || MakeItem === undefined) {
    await Promise.allSettled([token]);
    return false;
  }
  const text = asTextBlob(token);
  const [written] = await Promise.allSettled([clipboard.write([new MakeItem({ 'text/plain': text })]), text]);
  return written.status === 'fulfilled';
}
