/** Words for each state of the Shortcut test check. Pure, so every state's copy is tested. */
import type { GlyphKind } from '@/components/nett/state-glyph';
import { formatTime } from '@/lib/format/dates';
import { SHORTCUT_NAME } from './file';
import type { TestCheck } from './test-check';

export interface TestCheckCopy {
  glyph: GlyphKind | null;
  /** Announced (live region). Empty before the first listen. */
  title: string;
  detail: string | null;
  tips: readonly string[];
  /** The button label, or null while listening or done. */
  action: string | null;
}

// The Shortcut is named as the phone shows it (SHORTCUT_NAME), not as the product.
const QUIET_TIPS = [
  `Automation is on for ${SHORTCUT_NAME} and Confirm Before Run is off (on iOS 26: the Message automation runs ${SHORTCUT_NAME} and is set to Run Immediately).`,
  `You chose Always Allow when iOS asked whether ${SHORTCUT_NAME} may connect.`,
  'You pasted the whole token when Shortcuts asked for it.',
  'The message was a bank alert: the shortcut sends nothing else, by design.',
] as const;

export function testCheckCopy(state: TestCheck, deviceName: string, timeZone: string): TestCheckCopy {
  const none = { glyph: null, detail: null, tips: [], action: null };
  if (state.kind === 'idle') {
    return {
      ...none,
      title: '',
      detail: 'Tap Send a test below, or listen and wait for your next bank alert.',
      action: 'Listen for an alert',
    };
  }
  if (state.kind === 'listening') {
    return {
      ...none,
      glyph: 'estimated',
      title: `Listening for ${deviceName}…`,
      detail: 'Checking every 3 seconds for 5 minutes.',
    };
  }
  if (state.kind === 'heard') {
    return {
      ...none,
      glyph: 'verified',
      title: `Heard from ${deviceName} at ${formatTime(state.at, timeZone)}`,
      detail: 'The shortcut works. Bank alerts now reach Nett within seconds of arriving.',
    };
  }
  if (state.kind === 'quiet') {
    return {
      ...none,
      title: `Nothing from ${deviceName} yet`,
      detail: 'That is fine if no bank alert has arrived. If one has, check:',
      tips: QUIET_TIPS,
      action: 'Listen again',
    };
  }
  return {
    ...none,
    glyph: 'mismatch',
    title: 'Nett could not check just now',
    detail: 'Your connection may have dropped. Nothing is lost: the shortcut keeps sending either way.',
    action: 'Listen again',
  };
}
