/**
 * POST /auth/continue/session with the real Supabase adapter, offline: the Supabase URL here is
 * unreachable, so Auth never answers. That is an outage, not a refusal: the page says sign-in
 * could not be reached, and nothing is ever a server error.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { POST } from './route.ts';

const SITE = 'https://nett.example';

function base64Url(text: string): string {
  return btoa(text).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

describe('the email link session route (POST /auth/continue/session)', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('answers Auth being unreachable with the could-not-reach page, not a server error', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:9');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_test');
    const notJson = `${base64Url('{"alg":"HS256"}')}.${base64Url('not json')}.c2ln`;
    const request = new NextRequest(`${SITE}/auth/continue/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin: SITE },
      body: new URLSearchParams({ access_token: notJson }),
    });
    const response = await POST(request);
    expect({
      status: response.status,
      location: response.headers.get('location'),
      cookies: response.cookies.getAll().map((c) => c.name),
    }).toStrictEqual({ status: 303, location: `${SITE}/sign-in?error=link-unavailable`, cookies: [] });
  });
});
