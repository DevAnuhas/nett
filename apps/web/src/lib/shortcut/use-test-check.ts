'use client';
import { startTransition, useCallback, useEffect, useReducer } from 'react';
import type { DeviceStatus } from '@/lib/actions/device-status';
import type { Loaded } from '@/lib/data/load';
import { uiError } from '@/lib/ui-error';
import { IDLE_CHECK, POLL_INTERVAL_MS, testCheckReducer } from './test-check';

export type DeviceCheck = (input: { deviceId: string; since: string }) => Promise<Loaded<DeviceStatus>>;

const UNREACHABLE: Loaded<DeviceStatus> = { ok: false, error: uiError('unexpected') };

/**
 * Listen for the first message from `deviceId`: one poll per interval (the next is scheduled only
 * after the previous answer, so slow networks never stack requests), until heard, quiet or failed.
 */
export function useTestCheck(deviceId: string | null, check: DeviceCheck) {
  const [state, dispatch] = useReducer(testCheckReducer, IDLE_CHECK);

  useEffect(() => {
    let live = true;
    const poll = state.kind === 'listening' && deviceId !== null ? { deviceId, since: state.since } : null;
    const timer =
      poll === null
        ? null
        : setTimeout(() => {
            startTransition(async () => {
              const result = await check(poll).catch(() => UNREACHABLE);
              if (live) dispatch({ type: 'polled', result, now: new Date() });
            });
          }, POLL_INTERVAL_MS);
    return () => {
      live = false;
      if (timer !== null) clearTimeout(timer);
    };
  }, [state, deviceId, check]);

  const listen = useCallback(() => {
    if (deviceId !== null) dispatch({ type: 'start', now: new Date() });
  }, [deviceId]);

  return { state, listen };
}
