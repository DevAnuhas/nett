import 'server-only';
import { system } from '@nett/server';
import type { Sql } from '@nett/server';
import { resolveMerchantLogo } from '@nett/server/merchant-logos/resolve.ts';
import { sanitizeMerchantLogo } from './merchant-logo-image';
import { readMerchantLogoSource } from './merchant-logo-read';

export async function runMerchantLogoCheck(sql: Sql, now: Date): Promise<void> {
  const check = await system.claimMerchantLogoCheck(sql, now);
  if (check === null) return;
  const logo = await resolveMerchantLogo(check.source, {
    read: readMerchantLogoSource,
    sanitize: sanitizeMerchantLogo,
  });
  await system.saveScheduledMerchantLogo(sql, check, logo);
}
