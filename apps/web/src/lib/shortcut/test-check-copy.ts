/** Words for each state of the Shortcut test check. Pure, so every state's copy is tested. */
import type { GlyphKind } from '@/components/nett/state-glyph';
import { formatTime } from '@/lib/format/dates';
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

const QUIET_TIPS = [
  'The automation is set to Run Immediately.',
  'The sender pattern covers the bank that sent the SMS.',
  'The Authorization header is Bearer, one space, then the whole token.',
] as const;

export function testCheckCopy(state: TestCheck, deviceName: string, timeZone: string): TestCheckCopy {
  const none = { glyph: null, detail: null, tips: [], action: null };
  if (state.kind === 'idle') {
    return {
      ...none,
      title: '',
      detail:
        'Tap Listen, then get your bank to send an SMS: move Rs 10 between your own accounts, or pay for something small by card.',
      action: 'Listen for a test SMS',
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
      detail: 'The Shortcut works. Bank SMS now reach nett within seconds of arriving.',
    };
  }
  if (state.kind === 'quiet') {
    return {
      ...none,
      title: `Nothing from ${deviceName} yet`,
      detail: 'That is fine if no SMS has arrived. If one has, check:',
      tips: QUIET_TIPS,
      action: 'Listen again',
    };
  }
  return {
    ...none,
    glyph: 'mismatch',
    title: 'nett could not check just now',
    detail: 'Your connection may have dropped. Nothing is lost: the Shortcut keeps sending either way.',
    action: 'Listen again',
  };
}
