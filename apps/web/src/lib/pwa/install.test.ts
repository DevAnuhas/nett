import { describe, expect, it } from 'vitest';
import { shouldOfferIosInstall } from './install.ts';
import type { InstallContext } from './install.ts';

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const IPAD_AS_MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
const ANDROID =
  'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';

function ctx(partial: Partial<InstallContext>): InstallContext {
  return {
    userAgent: IPHONE,
    maxTouchPoints: 5,
    standalone: false,
    displayModeStandalone: false,
    dismissed: false,
    ...partial,
  };
}

describe('shouldOfferIosInstall', () => {
  it('offers on iPhone Safari', () => {
    expect(shouldOfferIosInstall(ctx({}))).toBe(true);
  });

  it('offers on iPadOS that reports as a Mac', () => {
    expect(shouldOfferIosInstall(ctx({ userAgent: IPAD_AS_MAC, maxTouchPoints: 5 }))).toBe(true);
  });

  it('does not offer on a real Mac or on Android (they have their own install UI)', () => {
    expect(shouldOfferIosInstall(ctx({ userAgent: IPAD_AS_MAC, maxTouchPoints: 0 }))).toBe(false);
    expect(shouldOfferIosInstall(ctx({ userAgent: ANDROID }))).toBe(false);
  });

  it('stays quiet once installed or dismissed', () => {
    expect(shouldOfferIosInstall(ctx({ standalone: true }))).toBe(false);
    expect(shouldOfferIosInstall(ctx({ displayModeStandalone: true }))).toBe(false);
    expect(shouldOfferIosInstall(ctx({ dismissed: true }))).toBe(false);
  });
});
