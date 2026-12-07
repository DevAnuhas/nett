import { normalizeMerchant } from '@nett/core/parsers/merchant.ts';
import { maybeOne, one } from '../db.ts';
import type { Ctx } from '../db.ts';
import { NettError } from '../errors.ts';
import type { AppStoreLogoFailure, LogoOrigin, LogoResolution, MerchantLogoSource } from './resolve.ts';

export interface ReviewedMerchantSource {
  source: MerchantLogoSource;
  revision: string;
  checked_at: Date | null;
  last_app_store_failure: AppStoreLogoFailure | null;
}

export interface LogoReviewRow {
  id: string;
  merchant_key: string;
  origin: LogoOrigin;
  source_url: string;
  status: 'review' | 'approved';
  width: number;
  height: number;
}

export type LogoReviewDecision = 'approve' | 'reject' | 'unpublish';

export async function requireLogoAdmin(ctx: Ctx): Promise<void> {
  const row = one(await ctx.tx<{ allowed: boolean }[]>`select nett.is_admin() as allowed`);
  if (!row.allowed) throw new NettError('not_found', 'Page not found.');
}

async function lockSource(ctx: Ctx, merchantKey: string): Promise<ReviewedMerchantSource> {
  return one(
    await ctx.tx<ReviewedMerchantSource[]>`
    select source, revision, checked_at, last_app_store_failure from nett.merchant_logo_sources where merchant_key = ${merchantKey} for update`,
    'Merchant source',
  );
}

export async function saveMerchantSource(ctx: Ctx, value: MerchantLogoSource): Promise<string> {
  await requireLogoAdmin(ctx);
  const merchantKey = normalizeMerchant(value.merchantKey);
  if (merchantKey.length === 0 || merchantKey.length > 160) {
    throw new NettError('invalid_input', 'Enter a merchant name.');
  }
  const changed = await ctx.tx<{ revision: string }[]>`
    insert into nett.merchant_logo_sources (merchant_key, source)
    values (${merchantKey}, ${ctx.tx.json({ ...value, merchantKey })})
    on conflict (merchant_key) do update set source = excluded.source, revision = gen_random_uuid(),
      checked_at = null, last_app_store_failure = null
    where nett.merchant_logo_sources.source is distinct from excluded.source
    returning revision`;
  if (changed.length > 0) {
    await ctx.tx`update nett.merchant_logo_assets set status = 'superseded', reviewed_at = ${ctx.now}
      where merchant_key = ${merchantKey} and status in ('review', 'approved')`;
  }
  return merchantKey;
}

export async function merchantLogoSources(ctx: Ctx): Promise<ReviewedMerchantSource[]> {
  await requireLogoAdmin(ctx);
  return [
    ...(await ctx.tx<ReviewedMerchantSource[]>`
    select source, revision, checked_at, last_app_store_failure from nett.merchant_logo_sources
    order by checked_at nulls first, merchant_key limit 100`),
  ];
}

export async function merchantLogoSource(ctx: Ctx, key: string): Promise<ReviewedMerchantSource> {
  await requireLogoAdmin(ctx);
  return one(
    await ctx.tx<ReviewedMerchantSource[]>`
    select source, revision, checked_at, last_app_store_failure from nett.merchant_logo_sources where merchant_key = ${key}`,
    'Merchant source',
  );
}

export async function logoReviewQueue(ctx: Ctx): Promise<LogoReviewRow[]> {
  await requireLogoAdmin(ctx);
  return [
    ...(await ctx.tx<LogoReviewRow[]>`
    select id, merchant_key, origin, source_url, status, width, height from nett.merchant_logo_assets
    where status in ('review', 'approved') order by created_at desc limit 100`),
  ];
}

export async function storeLogoCheck(
  ctx: Ctx,
  input: {
    merchantKey: string;
    revision: string;
    result: LogoResolution;
  },
): Promise<void> {
  await requireLogoAdmin(ctx);
  const { merchantKey, revision, result } = input;
  const current = await lockSource(ctx, merchantKey);
  if (current.revision !== revision) {
    throw new NettError('conflict', 'Merchant source changed during the check.');
  }
  await ctx.tx`update nett.merchant_logo_sources set checked_at = ${ctx.now},
    last_app_store_failure = ${result.appStoreFailure ?? null} where merchant_key = ${merchantKey}`;
  if (result.status === 'unresolved') return;
  const { png, width, height } = result.image;
  await ctx.tx`
    insert into nett.merchant_logo_assets (merchant_key, revision, origin, source_url, png, width, height)
    values (${merchantKey}, ${revision}, ${result.origin}, ${result.sourceUrl}, ${png}, ${width}, ${height})
    on conflict (merchant_key, revision, source_url, origin, png_hash) do nothing`;
}

export async function reviewMerchantLogo(ctx: Ctx, id: string, decision: LogoReviewDecision): Promise<void> {
  await requireLogoAdmin(ctx);
  const found = one(
    await ctx.tx<{ merchant_key: string }[]>`
    select merchant_key from nett.merchant_logo_assets where id = ${id}`,
    'Logo',
  );
  const source = await lockSource(ctx, found.merchant_key);
  const asset = one(
    await ctx.tx<{ revision: string; status: string }[]>`
    select revision, status from nett.merchant_logo_assets where id = ${id} for update`,
    'Logo',
  );
  const expected = decision === 'unpublish' ? 'approved' : 'review';
  if (source.revision !== asset.revision || asset.status !== expected) {
    throw new NettError('conflict', 'The logo changed. Review its current status.');
  }
  const approve = decision === 'approve';
  if (approve) {
    await ctx.tx`update nett.merchant_logo_assets set status = 'superseded', reviewed_at = ${ctx.now}
      where merchant_key = ${found.merchant_key} and status = 'approved'`;
  }
  await ctx.tx`update nett.merchant_logo_assets set status = ${approve ? 'approved' : 'rejected'},
    reviewed_at = ${ctx.now} where id = ${id}`;
}

export async function logoReviewBytes(ctx: Ctx, id: string): Promise<Uint8Array | null> {
  await requireLogoAdmin(ctx);
  return (
    maybeOne(
      await ctx.tx<{ png: Uint8Array }[]>`
    select png from nett.merchant_logo_assets where id = ${id} and status in ('review', 'approved')`,
    )?.png ?? null
  );
}

export async function publishedMerchantLogos(
  ctx: Ctx,
  keys: readonly string[],
): Promise<Record<string, string>> {
  // Older imports can carry a merchant spelling that predates the current normalization rules.
  // Resolve it using the canonical key, but return the original spelling the queue can join on.
  const byStoredKey = new Map(keys.map((key) => [key, normalizeMerchant(key)]));
  const unique = [...new Set(byStoredKey.values())].filter(Boolean).slice(0, 100);
  if (unique.length === 0) return {};
  const rows = await ctx.tx<{ merchant_key: string; logo_id: string }[]>`
    select merchant_key, logo_id from nett.published_merchant_logos(${unique}::text[])`;
  const byNormalizedKey = new Map(rows.map(({ merchant_key, logo_id }) => [merchant_key, logo_id]));
  return Object.fromEntries(
    [...byStoredKey].flatMap(([key, normalized]) => {
      const id = byNormalizedKey.get(normalized);
      return id === undefined ? [] : [[key, id]];
    }),
  );
}
