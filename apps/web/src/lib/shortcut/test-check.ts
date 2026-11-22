/**
 * The Shortcut guide's "Send a test SMS" check: listen for the first message from one device,
 * polling every few seconds, for a bounded time. Pure state; use-test-check.ts drives the timer.
 */
import type { Loaded } from '@/lib/data/load';
import type { DeviceStatus } from '@/lib/actions/device-status';

export const POLL_INTERVAL_MS = 3000;
export const LISTEN_FOR_MS = 5 * 60_000;

export type TestCheck =
  | { kind: 'idle' }
  /** `since`: only messages after this count. `polls` changes on every empty poll (next timer). */
  | { kind: 'listening'; since: string; until: number; polls: number }
  | { kind: 'heard'; at: string }
  /** Listened for LISTEN_FOR_MS and heard nothing: not an error, just not yet. */
  | { kind: 'quiet' }
  | { kind: 'failed' };

export type TestCheckEvent =
  | { type: 'start'; now: Date }
  | { type: 'polled'; result: Loaded<DeviceStatus>; now: Date };

export const IDLE_CHECK: TestCheck = { kind: 'idle' };

export function testCheckReducer(state: TestCheck, event: TestCheckEvent): TestCheck {
  if (event.type === 'start') {
    if (state.kind === 'listening') return state;
    return {
      kind: 'listening',
      since: event.now.toISOString(),
      until: event.now.getTime() + LISTEN_FOR_MS,
      polls: 0,
    };
  }
  if (state.kind !== 'listening') return state;
  const { result, now } = event;
  if (!result.ok) return { kind: 'failed' };
  if (result.data.heardFrom) return { kind: 'heard', at: result.data.lastUsedAt ?? now.toISOString() };
  if (now.getTime() >= state.until) return { kind: 'quiet' };
  return { ...state, polls: state.polls + 1 };
}
