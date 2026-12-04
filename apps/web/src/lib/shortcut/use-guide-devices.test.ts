// @vitest-environment happy-dom
/**
 * The guide re-issues a token only for the device its link names (D-056). A device made on the page,
 * by "Add the Nett Shortcut" or by hand in "Set it up manually", never becomes the device a later
 * tap re-issues: another phone may be about to use its token, and a shortcut fails silently on 401.
 */
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CreatedSecret, DeviceView } from '@nett/server/contracts.ts';
import { guideDevices } from './devices';
import { useGuideDevices } from './use-guide-devices';

const LINKED = '0b3f1c2e-0012-4000-8000-0000000000a1';
const UNUSED = '0b3f1c2e-0012-4000-8000-0000000000b2';
const MADE = '0b3f1c2e-0012-4000-8000-0000000000c3';

function view(id: string, name: string): DeviceView {
  return {
    id,
    name,
    tokenPrefix: 'nett_dev_test',
    createdAt: '2026-12-04T09:00:00+05:30',
    lastUsedAt: null,
    revokedAt: null,
    smsCount: 0,
  };
}

function made(id: string, name: string): CreatedSecret<DeviceView> {
  return { item: view(id, name), token: 'nett_dev_SYNTHETICtokenForGuideHookTest' };
}

describe('useGuideDevices', () => {
  afterEach(() => {
    cleanup();
  });

  it('without a link, sets up no device even when one has never sent: the tap makes a new one', () => {
    const { result } = renderHook(() => useGuideDevices(guideDevices([view(UNUSED, 'iPad')])));
    expect(result.current.setupDevice).toBeNull();
  });

  it('never re-issues a device made on the page, on a later tap without a link', () => {
    const { result } = renderHook(() => useGuideDevices(guideDevices([view(UNUSED, 'iPad')])));
    act(() => {
      result.current.handleCreated(made(MADE, 'iPhone'));
    });
    expect([result.current.setupDevice, result.current.device?.id, result.current.token]).toStrictEqual([
      null,
      MADE,
      'nett_dev_SYNTHETICtokenForGuideHookTest',
    ]);
  });

  it('re-issues the linked device, and still that one after its new token is made', () => {
    const views = [view(LINKED, 'iPhone 14 Pro'), view(UNUSED, 'iPad')];
    const { result } = renderHook(() => useGuideDevices(guideDevices(views, LINKED)));
    expect(result.current.setupDevice?.id).toBe(LINKED);
    act(() => {
      result.current.handleCreated(made(LINKED, 'iPhone 14 Pro'));
    });
    expect([result.current.setupDevice?.id, result.current.device?.id]).toStrictEqual([LINKED, LINKED]);
  });
});
