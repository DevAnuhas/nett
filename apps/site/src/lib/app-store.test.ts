import { describe, expect, it } from 'vitest';
import { APP_STORE_URL } from '@/lib/site';
import { appStoreState, primaryAction } from './app-store';

const LISTING = 'https://apps.apple.com/lk/app/nett-savings/id1234567890';

describe('appStoreState', () => {
  it('says the app is coming while there is no listing', () => {
    expect(appStoreState(null)).toStrictEqual({
      listed: false,
      name: 'Nett Savings',
      availability: 'Sri Lanka',
    });
  });

  it('becomes the real link once the listing’s address is set, and reads the app’s id from it', () => {
    expect(appStoreState(LISTING)).toStrictEqual({
      listed: true,
      url: LISTING,
      appId: '1234567890',
      name: 'Nett Savings',
      availability: 'Sri Lanka',
    });
  });

  it.each([
    'http://apps.apple.com/lk/app/nett-savings/id1234567890',
    'https://apps.apple.com.example.test/lk/app/nett-savings/id1234567890',
    'https://example.test/lk/app/nett-savings/id1234567890',
    'https://apps.apple.com/lk/app/nett-savings',
    'https://apps.apple.com/lk/app/nett-savings/id1234567890/../../x',
    // oxlint-disable-next-line no-script-url -- the address a careless edit must never get past the check
    'javascript:alert(1)',
    '',
  ])('refuses %j, which is not an App Store listing', (url) => {
    expect(() => appStoreState(url)).toThrow('APP_STORE_URL must be');
  });

  it('reads the one constant by default, which is not set yet', () => {
    expect([APP_STORE_URL, appStoreState().listed]).toStrictEqual([null, false]);
  });
});

describe('primaryAction', () => {
  it('leads to the download page until the app is listed', () => {
    expect(primaryAction(appStoreState(null))).toStrictEqual({ href: '/download', label: 'Get Nett' });
  });

  it('is the listing itself once it is', () => {
    expect(primaryAction(appStoreState(LISTING))).toStrictEqual({
      href: LISTING,
      label: 'Download for iPhone',
    });
  });
});
