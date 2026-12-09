import { describe, expect, it, vi } from 'vitest';
import type { Fetch } from '@nett/app-api/apns.ts';
import { createDb } from '@nett/server/db.ts';
import { parseServerEnv } from '@/env';
import { sendConfiguredApnsCanary } from './apns-canary';

const env = parseServerEnv({
  NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:1',
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'synthetic-publishable',
  SUPABASE_SECRET_KEY: 'synthetic-secret',
  DATABASE_URL: 'postgresql://nett_app@127.0.0.1:1/postgres',
});

describe('sandbox APNs canary arming', () => {
  it.each([
    [undefined, 'production'],
    ['on', 'production'],
    ['owner-sandbox', 'production'],
    ['canary', 'preview'],
    ['canary', undefined],
  ])('leaves delivery disabled for flag %s and deployment %s', async (flag, deployment) => {
    const sql = createDb(env.DATABASE_URL);
    const fetch = vi.fn<Fetch>(async () => new Response());
    try {
      await expect(
        sendConfiguredApnsCanary(sql, { ...env, NETT_APNS: flag, VERCEL_ENV: deployment }, fetch),
      ).resolves.toStrictEqual({ status: 'disabled', auditRecorded: null });
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      await sql.end();
    }
  });

  it('refuses to arm without an exact owner, binding and sign-in', async () => {
    const sql = createDb(env.DATABASE_URL);
    const fetch = vi.fn<Fetch>(async () => new Response());
    try {
      await expect(
        sendConfiguredApnsCanary(sql, { ...env, NETT_APNS: 'canary', VERCEL_ENV: 'production' }, fetch),
      ).rejects.toThrow('Invalid input');
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      await sql.end();
    }
  });
});
