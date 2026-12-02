import { describe, expect, it } from 'vitest';
import { uiError } from '@/lib/ui-error';
import { LISTEN_FOR_MS, IDLE_CHECK, testCheckReducer } from './test-check';
import type { TestCheck } from './test-check';

const START = new Date('2026-12-02T09:00:00+05:30');
const later = (ms: number): Date => new Date(START.getTime() + ms);

function listening(): Extract<TestCheck, { kind: 'listening' }> {
  const state = testCheckReducer(IDLE_CHECK, { type: 'start', now: START });
  if (state.kind !== 'listening') throw new Error('expected listening');
  return state;
}

describe('testCheckReducer', () => {
  it('starts listening from now, for a bounded time', () => {
    const state = listening();
    expect(state.since).toBe(START.toISOString());
    expect(state.until).toBe(START.getTime() + LISTEN_FOR_MS);
    expect(state.polls).toBe(0);
  });

  it('keeps listening (one more poll) while nothing has arrived', () => {
    const next = testCheckReducer(listening(), {
      type: 'polled',
      result: { ok: true, data: { heardFrom: false, lastUsedAt: null } },
      now: later(3000),
    });
    expect(next).toMatchObject({ kind: 'listening', polls: 1 });
  });

  it('turns green with the time the message landed', () => {
    const at = later(4000).toISOString();
    const next = testCheckReducer(listening(), {
      type: 'polled',
      result: { ok: true, data: { heardFrom: true, lastUsedAt: at } },
      now: later(6000),
    });
    expect(next).toStrictEqual({ kind: 'heard', at });
  });

  it('uses the poll time when the server has no last-used time', () => {
    const next = testCheckReducer(listening(), {
      type: 'polled',
      result: { ok: true, data: { heardFrom: true, lastUsedAt: null } },
      now: later(6000),
    });
    expect(next).toStrictEqual({ kind: 'heard', at: later(6000).toISOString() });
  });

  it('goes quiet (not failed) when the listening window ends', () => {
    const next = testCheckReducer(listening(), {
      type: 'polled',
      result: { ok: true, data: { heardFrom: false, lastUsedAt: null } },
      now: later(LISTEN_FOR_MS),
    });
    expect(next).toStrictEqual({ kind: 'quiet' });
  });

  it('a message in the last poll still wins over the timeout', () => {
    const at = later(LISTEN_FOR_MS - 1000).toISOString();
    const next = testCheckReducer(listening(), {
      type: 'polled',
      result: { ok: true, data: { heardFrom: true, lastUsedAt: at } },
      now: later(LISTEN_FOR_MS + 2000),
    });
    expect(next).toStrictEqual({ kind: 'heard', at });
  });

  it('stops on an error and says so', () => {
    const next = testCheckReducer(listening(), {
      type: 'polled',
      result: { ok: false, error: uiError('unexpected') },
      now: later(3000),
    });
    expect(next).toStrictEqual({ kind: 'failed' });
  });

  it('ignores a late poll after it stopped listening', () => {
    const late = {
      type: 'polled',
      result: { ok: true, data: { heardFrom: true, lastUsedAt: null } },
      now: later(3000),
    } as const;
    for (const state of [IDLE_CHECK, { kind: 'quiet' }, { kind: 'failed' }] satisfies TestCheck[]) {
      expect(testCheckReducer(state, late)).toBe(state);
    }
    const heard: TestCheck = { kind: 'heard', at: START.toISOString() };
    expect(testCheckReducer(heard, late)).toBe(heard);
  });

  it('can listen again after going quiet or failing', () => {
    for (const state of [{ kind: 'quiet' }, { kind: 'failed' }] satisfies TestCheck[]) {
      expect(testCheckReducer(state, { type: 'start', now: later(1000) })).toMatchObject({
        kind: 'listening',
        since: later(1000).toISOString(),
      });
    }
  });
});
