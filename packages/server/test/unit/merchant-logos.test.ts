import { describe, expect, it } from 'vitest';
import { resolveMerchantLogo } from '../../src/merchant-logos/resolve.ts';
import type { LogoPorts, MerchantLogoSource } from '../../src/merchant-logos/resolve.ts';

const SITE = 'https://sample-merchant.example';
const ASSET = 'https://images.sample-merchant.example/logo.png';
const ARTWORK = 'https://sample-app-artwork.example/logo.png';
const LOOKUP = 'https://itunes.apple.com/lookup?id=100';

const SOURCE: MerchantLogoSource = {
  merchantKey: 'SAMPLE MERCHANT',
  website: `${SITE}/`,
  websiteAssetHosts: ['images.sample-merchant.example'],
  appStore: {
    id: 100,
    seller: 'Sample Seller',
    assetHosts: ['sample-app-artwork.example'],
    permission: 'Sample permission',
  },
};

function sources(responses: Record<string, string>): { ports: LogoPorts; visits: string[] } {
  const visits: string[] = [];
  return {
    visits,
    ports: {
      read: async (url) => {
        visits.push(url.href);
        const response = responses[url.href];
        return response === undefined
          ? null
          : { bytes: new TextEncoder().encode(response), contentType: 'sample' };
      },
      sanitize: async (bytes) =>
        new TextDecoder().decode(bytes) === 'sample-valid-image'
          ? { png: Uint8Array.of(0), width: 128, height: 128 }
          : null,
    },
  };
}

function lookup(sellerName: string, sellerUrl = SITE): string {
  return JSON.stringify({ results: [{ trackId: 100, sellerName, sellerUrl, artworkUrl512: ARTWORK }] });
}

describe('public merchant logo resolution', () => {
  it('prefers the exact App Store seller, reviewed domain and permitted artwork', async () => {
    const { ports, visits } = sources({ [LOOKUP]: lookup('Sample Seller'), [ARTWORK]: 'sample-valid-image' });
    await expect(resolveMerchantLogo(SOURCE, ports)).resolves.toMatchObject({
      status: 'review',
      origin: 'app_store',
      sourceUrl: ARTWORK,
    });
    expect(visits).toStrictEqual([LOOKUP, ARTWORK]);
  });

  it.each([
    [lookup('Unrelated Seller'), 'unverified_identity'],
    [lookup('Sample Seller', 'https://sample-other.example'), 'unverified_identity'],
    [JSON.stringify({ results: [{ trackId: 101 }, { trackId: 100 }] }), 'ambiguous_match'],
  ])(
    'uses the verified website when App Store identity cannot be used',
    async (response, appStoreFailure) => {
      const { ports, visits } = sources({
        [LOOKUP]: response,
        [`${SITE}/`]: `<link href="${ASSET}" rel="icon">`,
        [ASSET]: 'sample-valid-image',
      });
      await expect(resolveMerchantLogo(SOURCE, ports)).resolves.toMatchObject({
        status: 'review',
        origin: 'site_icon',
        appStoreFailure,
      });
      expect(visits).toStrictEqual([LOOKUP, `${SITE}/`, ASSET]);
    },
  );

  it('skips unpermitted Apple art and falls back to favicon after invalid declared artwork', async () => {
    const source: MerchantLogoSource = { ...SOURCE, appStore: { ...SOURCE.appStore!, permission: null } };
    const { ports, visits } = sources({
      [`${SITE}/`]: `<head><link rel='shortcut icon' href='${ASSET}'></head>`,
      [ASSET]: 'invalid',
      [`${SITE}/favicon.ico`]: 'sample-valid-image',
    });
    await expect(resolveMerchantLogo(source, ports)).resolves.toMatchObject({
      status: 'review',
      origin: 'favicon',
      appStoreFailure: 'permission_missing',
    });
    expect(visits).toStrictEqual([`${SITE}/`, ASSET, `${SITE}/favicon.ico`]);
  });

  it('does not fetch an icon URL outside the reviewed public sources', async () => {
    const { ports, visits } = sources({
      [`${SITE}/`]: `<link rel=icon href='https://sample-unreviewed.example/logo.png'>`,
    });
    await expect(resolveMerchantLogo({ ...SOURCE, appStore: undefined }, ports)).resolves.toStrictEqual({
      status: 'unresolved',
    });
    expect(visits).toStrictEqual([`${SITE}/`, `${SITE}/favicon.ico`]);
  });
});
