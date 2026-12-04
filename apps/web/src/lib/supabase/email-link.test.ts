/**
 * The sign-in email's link must use the implicit flow (D-046 as amended): a PKCE link only finishes
 * in the browser that asked. J14 mints its links with the Admin API, so only this test notices the
 * sender drifting back to PKCE. Supabase is a fake fetch that records the /otp request.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEmailLinkSender } from './email-link.ts';

interface OtpRequest {
  path: string;
  redirectTo: string | null;
  codeChallenge: unknown;
}

function recordingFetch(requests: OtpRequest[]): typeof fetch {
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
    requests.push({
      path: url.pathname,
      redirectTo: url.searchParams.get('redirect_to'),
      codeChallenge: typeof body === 'object' && body !== null ? Reflect.get(body, 'code_challenge') : null,
    });
    return Response.json({});
  };
}

describe('createEmailLinkSender', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('asks for an implicit-flow link (no PKCE challenge) landing on the redirect it was given', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.example');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_test');
    const requests: OtpRequest[] = [];
    vi.stubGlobal('fetch', recordingFetch(requests));
    const redirect = 'https://nett.example/auth/continue?next=%2Ftimeline';
    const { error } = await createEmailLinkSender().auth.signInWithOtp({
      email: 'someone@example.com',
      options: { emailRedirectTo: redirect },
    });
    expect([error, requests]).toStrictEqual([
      null,
      [{ path: '/auth/v1/otp', redirectTo: redirect, codeChallenge: null }],
    ]);
  });
});
