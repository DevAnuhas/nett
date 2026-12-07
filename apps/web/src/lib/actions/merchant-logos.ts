'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { audited, withUser } from '@nett/server';
import {
  merchantLogoSource,
  reviewMerchantLogo,
  saveMerchantSource,
  storeLogoCheck,
} from '@nett/server/merchant-logos/store.ts';
import { resolveMerchantLogo } from '@nett/server/merchant-logos/resolve.ts';
import { getViewer } from '@/lib/data/viewer';
import { getSql, keepAlive, WRITE_ACQUIRE_TIMEOUT_MS } from '@/lib/server/db';
import { sanitizeMerchantLogo } from '@/lib/server/merchant-logo-image';
import { readMerchantLogoSource } from '@/lib/server/merchant-logo-read';
import { notFound } from 'next/navigation';

const PAGE = '/admin/merchant-logos';
const publicHost = z
  .string()
  .trim()
  .toLowerCase()
  .max(253)
  .regex(/^[a-z0-9.-]+\.[a-z]+[a-z0-9-]*$/u);
const publicSite = z
  .url({ protocol: /^https$/u })
  .max(2048)
  .refine((input) => {
    const url = new URL(input);
    return (
      url.username === '' && url.password === '' && url.port === '' && url.search === '' && url.hash === ''
    );
  });
const source = z.object({
  merchantKey: z.string().trim().min(1).max(160),
  website: publicSite,
  websiteAssetHosts: z.array(publicHost).max(5),
  appStore: z
    .object({
      id: z.number().int().min(1),
      seller: z.string().trim().min(1).max(160),
      assetHosts: z.array(publicHost).min(1).max(5),
      permission: z.string().trim().max(280).nullable(),
    })
    .optional(),
});

function publicValue(form: FormData, key: string): string {
  const value = form.get(key);
  return typeof value === 'string' ? value.trim() : '';
}

function hosts(value: string): string[] {
  return value
    .split(',')
    .map((host) => host.trim())
    .filter(Boolean);
}

export async function saveMerchantLogoSourceAction(form: FormData): Promise<void> {
  const viewer = await getViewer();
  if (viewer.kind !== 'user') notFound();
  const appId = publicValue(form, 'appId');
  const value = source.parse({
    merchantKey: publicValue(form, 'merchantKey'),
    website: publicValue(form, 'website'),
    websiteAssetHosts: hosts(publicValue(form, 'websiteAssetHosts')),
    ...(appId === ''
      ? {}
      : {
          appStore: {
            id: Number(appId),
            seller: publicValue(form, 'seller'),
            assetHosts: hosts(publicValue(form, 'storeAssetHosts')),
            permission: publicValue(form, 'permission') || null,
          },
        }),
  });
  await keepAlive(
    audited(
      getSql(),
      viewer.actor,
      { action: 'admin.logo_source', acquireTimeoutMs: WRITE_ACQUIRE_TIMEOUT_MS },
      async (ctx) => saveMerchantSource(ctx, value),
    ),
  );
  revalidatePath(PAGE);
}

export async function checkMerchantLogoAction(form: FormData): Promise<void> {
  const viewer = await getViewer();
  if (viewer.kind !== 'user') notFound();
  const key = publicValue(form, 'merchantKey');
  const sql = getSql();
  const picked = await withUser(sql, viewer.actor, async (ctx) => merchantLogoSource(ctx, key), {
    readOnly: true,
  });
  const result = await resolveMerchantLogo(picked.source, {
    read: readMerchantLogoSource,
    sanitize: sanitizeMerchantLogo,
  });
  await keepAlive(
    audited(
      sql,
      viewer.actor,
      { action: 'admin.logo_check', acquireTimeoutMs: WRITE_ACQUIRE_TIMEOUT_MS },
      async (ctx) => storeLogoCheck(ctx, { merchantKey: key, revision: picked.revision, result }),
    ),
  );
  revalidatePath(PAGE);
}

export async function reviewMerchantLogoAction(form: FormData): Promise<void> {
  const viewer = await getViewer();
  if (viewer.kind !== 'user') notFound();
  const id = z.uuid().parse(publicValue(form, 'id'));
  const decision = z.enum(['approve', 'reject', 'unpublish']).parse(publicValue(form, 'decision'));
  await keepAlive(
    audited(
      getSql(),
      viewer.actor,
      {
        action: 'admin.logo_review',
        acquireTimeoutMs: WRITE_ACQUIRE_TIMEOUT_MS,
        target: () => ({ type: 'merchant_logo', id }),
      },
      async (ctx) => reviewMerchantLogo(ctx, id, decision),
    ),
  );
  revalidatePath(PAGE);
}
