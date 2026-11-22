// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeviceStatus } from '@/lib/actions/device-status';
import type { Loaded } from '@/lib/data/load';
import { uiError } from '@/lib/ui-error';
import { LISTEN_FOR_MS, POLL_INTERVAL_MS } from './test-check';
import { useTestCheck } from './use-test-check';

const DEVICE = '0b3f1c2e-0009-4000-8000-0000000000aa';
const START = new Date('2026-12-02T09:00:00+05:30');
const HEARD_AT = new Date(START.getTime() + 7000).toISOString();
const QUIET: Loaded<DeviceStatus> = { ok: true, data: { heardFrom: false, lastUsedAt: null } };
const HEARD: Loaded<DeviceStatus> = { ok: true, data: { heardFrom: true, lastUsedAt: HEARD_AT } };
const FAILED: Loaded<DeviceStatus> = { ok: false, error: uiError('unexpected') };
const WINDOW_POLLS = Math.ceil(LISTEN_FOR_MS / POLL_INTERVAL_MS);

/** A fake device-status action: answers from a script (the last answer repeats), records calls. */
function fakeCheck(script: readonly Loaded<DeviceStatus>[]) {
  const calls: { deviceId: string; since: string }[] = [];
  const check = async (input: { deviceId: string; since: string }): Promise<Loaded<DeviceStatus>> => {
    calls.push(input);
    return script[Math.min(calls.length, script.length) - 1] ?? QUIET;
  };
  return { check, calls };
}

async function offline(): Promise<Loaded<DeviceStatus>> {
  throw new TypeError('Failed to fetch');
}

async function tick(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

/** One interval at a time, like a real clock: each answer commits before the next poll is set. */
async function intervals(count: number): Promise<void> {
  for (let i = 0; i < count; i += 1) {
    // oxlint-disable-next-line no-await-in-loop -- each interval must settle before the next starts
    await tick(POLL_INTERVAL_MS);
  }
}

function listening(deviceId: string | null, check: Parameters<typeof useTestCheck>[1]) {
  const hook = renderHook(() => useTestCheck(deviceId, check));
  act(() => {
    hook.result.current.listen();
  });
  return hook;
}

describe('useTestCheck', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: START });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('does nothing until asked to listen', async () => {
    const { check, calls } = fakeCheck([QUIET]);
    const { result } = renderHook(() => useTestCheck(DEVICE, check));
    await intervals(3);
    expect(result.current.state.kind).toBe('idle');
    expect(calls).toHaveLength(0);
  });

  it('polls once per interval, never sooner', async () => {
    const { check, calls } = fakeCheck([QUIET]);
    const { result } = listening(DEVICE, check);
    expect(result.current.state.kind).toBe('listening');
    await tick(POLL_INTERVAL_MS - 1);
    expect(calls).toHaveLength(0);
    await tick(1);
    expect(calls).toHaveLength(1);
  });

  it('asks about this device since the moment listening began', async () => {
    const { check, calls } = fakeCheck([QUIET]);
    listening(DEVICE, check);
    await intervals(3);
    expect(calls).toStrictEqual(
      Array.from({ length: 3 }, () => ({ deviceId: DEVICE, since: START.toISOString() })),
    );
  });

  it('turns green on the first message and stops polling', async () => {
    const { check, calls } = fakeCheck([QUIET, QUIET, HEARD]);
    const { result } = listening(DEVICE, check);
    await intervals(3);
    expect(result.current.state).toStrictEqual({ kind: 'heard', at: HEARD_AT });
    await intervals(5);
    expect(calls).toHaveLength(3);
  });

  it('goes quiet after the listening window and stops polling', async () => {
    const { check, calls } = fakeCheck([QUIET]);
    const { result } = listening(DEVICE, check);
    await intervals(WINDOW_POLLS - 1);
    expect(result.current.state.kind).toBe('listening');
    await intervals(1);
    expect(result.current.state.kind).toBe('quiet');
    await intervals(5);
    expect(calls).toHaveLength(WINDOW_POLLS);
  });

  it('stops on a failed check, and can listen again', async () => {
    const { check, calls } = fakeCheck([FAILED, QUIET]);
    const { result } = listening(DEVICE, check);
    await intervals(3);
    expect(result.current.state.kind).toBe('failed');
    expect(calls).toHaveLength(1);
    act(() => {
      result.current.listen();
    });
    await intervals(1);
    expect(result.current.state.kind).toBe('listening');
    expect(calls).toHaveLength(2);
  });

  it('a thrown check (offline) fails calmly instead of crashing', async () => {
    const { result } = listening(DEVICE, offline);
    await intervals(1);
    expect(result.current.state.kind).toBe('failed');
  });

  it('stops polling when unmounted', async () => {
    const { check, calls } = fakeCheck([QUIET]);
    const { unmount } = listening(DEVICE, check);
    await intervals(1);
    unmount();
    await intervals(5);
    expect(calls).toHaveLength(1);
  });

  it('cannot listen without a device', async () => {
    const { check, calls } = fakeCheck([QUIET]);
    const { result } = listening(null, check);
    await intervals(2);
    expect(result.current.state.kind).toBe('idle');
    expect(calls).toHaveLength(0);
  });
});
