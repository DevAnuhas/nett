import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { one } from '../../src/db.ts';
import { merchantLogos, system } from '../../src/index.ts';
import { asUser, createTestUser, deleteTestUsers, supabaseAdminSql, testSql } from './helpers.ts';
import type { TestUser } from './helpers.ts';

const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAHUlEQVQ4jWMwydnwnxLMMGrA/9Ew2DAaBjnDIgwAb9FPHxRDnecAAAAASUVORK5CYII=';

function octets(png: Uint8Array | null): number[] | null {
  return png === null ? null : [...png];
}

describe('merchant logo review storage', () => {
  const users: TestUser[] = [];
  const keys: string[] = [];
  let admin: ReturnType<typeof supabaseAdminSql>;

  beforeAll(() => {
    admin = supabaseAdminSql();
  });

  afterAll(async () => {
    try {
      await admin`delete from nett.merchant_logo_sources where merchant_key = any(${keys}::text[])`;
    } finally {
      await admin.end({ timeout: 5 });
    }
    await deleteTestUsers(...users);
  });

  it('publishes only reviewed, current public artwork and lets the operator unpublish it', async () => {
    const operator = await createTestUser('logo-operator');
    const member = await createTestUser('logo-member');
    users.push(operator, member);
    await testSql()`insert into nett.admins (user_id) values (${operator.userId})`;
    const unique = crypto.randomUUID().replaceAll('-', '').toUpperCase();
    const source = {
      merchantKey: `SAMPLE LOGO ${unique}`,
      website: 'https://sample-shop.example/',
      websiteAssetHosts: [],
    };
    const key = await asUser(operator, async (ctx) => merchantLogos.saveMerchantSource(ctx, source));
    keys.push(key);
    const found = await asUser(operator, async (ctx) => merchantLogos.merchantLogoSource(ctx, key));
    const png = new Uint8Array(Buffer.from(PNG, 'base64'));
    await asUser(operator, async (ctx) =>
      merchantLogos.storeLogoCheck(ctx, {
        merchantKey: key,
        revision: found.revision,
        result: {
          status: 'review',
          origin: 'site_icon',
          sourceUrl: 'https://sample-shop.example/icon.png',
          image: { png, width: 16, height: 16 },
        },
      }),
    );
    const queue = await asUser(operator, merchantLogos.logoReviewQueue);
    const assetId = one(queue.filter(({ merchant_key }) => merchant_key === key)).id;
    const read = async () => system.publishedMerchantLogo(admin, assetId, new AbortController().signal);
    const legacyKey = key.toLowerCase();
    const lookup = async () =>
      asUser(member, async (ctx) => merchantLogos.publishedMerchantLogos(ctx, [key, legacyKey]));
    expect([await read(), await lookup()]).toStrictEqual([null, {}]);
    await expect(asUser(member, merchantLogos.logoReviewQueue)).rejects.toMatchObject({
      code: 'not_found',
    });
    await asUser(operator, async (ctx) => merchantLogos.reviewMerchantLogo(ctx, assetId, 'approve'));
    await expect(
      asUser(operator, async (ctx) => merchantLogos.reviewMerchantLogo(ctx, assetId, 'reject')),
    ).rejects.toMatchObject({ code: 'conflict' });
    expect([octets(await read()), await lookup()]).toStrictEqual([
      [...png],
      { [key]: assetId, [legacyKey]: assetId },
    ]);
    await asUser(operator, async (ctx) => merchantLogos.reviewMerchantLogo(ctx, assetId, 'unpublish'));
    expect([await read(), await lookup()]).toStrictEqual([null, {}]);
  });

  it('removes published artwork when its recorded source permission is withdrawn', async () => {
    const operator = await createTestUser('logo-revocation');
    users.push(operator);
    await testSql()`insert into nett.admins (user_id) values (${operator.userId})`;
    const key = `SAMPLE STORE ${crypto.randomUUID().replaceAll('-', '').toUpperCase()}`;
    const appStore = { id: 100, seller: 'Sample Seller', assetHosts: ['sample-cdn.example'] };
    const source = { merchantKey: key, website: 'https://sample-shop.example/', websiteAssetHosts: [] };
    const stored = await asUser(operator, async (ctx) =>
      merchantLogos.saveMerchantSource(ctx, {
        ...source,
        appStore: { ...appStore, permission: 'Synthetic fixture permission' },
      }),
    );
    keys.push(stored);
    const { revision } = await asUser(operator, async (ctx) => merchantLogos.merchantLogoSource(ctx, stored));
    const png = new Uint8Array(Buffer.from(PNG, 'base64'));
    await asUser(operator, async (ctx) =>
      merchantLogos.storeLogoCheck(ctx, {
        merchantKey: stored,
        revision,
        result: {
          status: 'review',
          origin: 'app_store',
          sourceUrl: 'https://sample-cdn.example/icon.png',
          image: { png, width: 16, height: 16 },
        },
      }),
    );
    const queue = await asUser(operator, merchantLogos.logoReviewQueue);
    const asset = one(queue.filter((value) => value.merchant_key === stored));
    await asUser(operator, async (ctx) => merchantLogos.reviewMerchantLogo(ctx, asset.id, 'approve'));
    const read = async () => system.publishedMerchantLogo(admin, asset.id, new AbortController().signal);
    expect(octets(await read())).toStrictEqual([...png]);
    await asUser(operator, async (ctx) =>
      merchantLogos.saveMerchantSource(ctx, {
        ...source,
        appStore: { ...appStore, permission: null },
      }),
    );
    await expect(read()).resolves.toBeNull();
    await expect(
      asUser(operator, async (ctx) => merchantLogos.publishedMerchantLogos(ctx, [stored])),
    ).resolves.toStrictEqual({});
  });
});
