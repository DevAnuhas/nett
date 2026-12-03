/**
 * The Supabase adapter for POST /auth/continue/session tells a refusal (the token is no good) from
 * an outage (Auth could not be reached or failed): the first is a spent link, the second says sign-in
 * could not be reached. Supabase is a fake fetch here.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthUnavailableError } from '@/lib/auth/link-post';
import { supabaseLinkSignIn } from './link-session.ts';

const TOKEN = 'eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJ1In0.c2ln';

function answering(status: number | 'network'): typeof fetch {
  return async () => {
    if (status === 'network') throw new TypeError('fetch failed');
    return Response.json({ code: status, msg: 'synthetic' }, { status });
  };
}

function stubbed(status: number | 'network') {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.example');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_test');
  vi.stubGlobal('fetch', answering(status));
  return supabaseLinkSignIn();
}

describe('supabaseLinkSignIn', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it.each([401, 403])('reads Auth refusing the token (%i) as no user', async (status) => {
    await expect(stubbed(status).userOf(TOKEN)).resolves.toBeNull();
  });

  it.each([503, 'network'] as const)(
    'reads Auth down (%s) as unavailable, not as a refusal',
    async (status) => {
      await expect(stubbed(status).userOf(TOKEN)).rejects.toBeInstanceOf(AuthUnavailableError);
    },
  );

  it('reads Auth throttling (429, its per-IP limit) as unavailable: the token was not refused', async () => {
    await expect(stubbed(429).userOf(TOKEN)).rejects.toBeInstanceOf(AuthUnavailableError);
    await expect(stubbed(429).revoke(TOKEN)).rejects.toBeInstanceOf(AuthUnavailableError);
  });

  it('reads a refused sign-out as not ended, and Auth down while ending it as unavailable', async () => {
    await expect(stubbed(403).revoke(TOKEN)).resolves.toBe(false);
    await expect(stubbed(503).revoke(TOKEN)).rejects.toBeInstanceOf(AuthUnavailableError);
  });
});
