import { describe, expect, it } from 'vitest';
import { linkArrival, linkErrorCode } from './link-arrival.ts';

function base64Url(text: string): string {
  return btoa(text).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

function accessTokenWith(claims: Record<string, unknown>): string {
  return `${base64Url('{"alg":"ES256"}')}.${base64Url(JSON.stringify(claims))}.c2ln`;
}

const ACCESS = accessTokenWith({ sub: 'u-1', email: 'owner@gmail.com' });
const TOKENS = `#access_token=${ACCESS}&expires_at=1796000000&expires_in=3600&refresh_token=r3fr3sh&token_type=bearer&type=magiclink`;

describe('linkArrival (what the email link brought to /auth/continue)', () => {
  it('keeps only the access token, and the full address of the account it signs into', () => {
    expect(linkArrival(TOKENS)).toStrictEqual({
      kind: 'tokens',
      accessToken: ACCESS,
      account: 'owner@gmail.com',
    });
  });

  it('reads a token whose email claim is not an address as a spent link', () => {
    const hash = `#access_token=${accessTokenWith({ sub: 'u-1', email: 'not an address' })}&refresh_token=r`;
    expect(linkArrival(hash)).toStrictEqual({ kind: 'failed', reason: 'spent' });
  });

  it('reads a token naming no email address as a spent link: there is no account to show', () => {
    const hash = `#access_token=${accessTokenWith({ sub: 'u-1' })}&refresh_token=r`;
    expect(linkArrival(hash)).toStrictEqual({ kind: 'failed', reason: 'spent' });
  });

  it.each([
    '#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired',
    '#error=server_error&error_description=Something',
  ])('reads an error Supabase redirected with as a spent link (%s)', (hash) => {
    expect(linkArrival(hash)).toStrictEqual({ kind: 'failed', reason: 'spent' });
  });

  it.each([
    '',
    '#',
    '#access_token=only-one-half',
    '#refresh_token=only-the-other',
    '#access_token=&refresh_token=',
  ])('treats a link that brought no tokens as spent (%s)', (hash) => {
    expect(linkArrival(hash)).toStrictEqual({ kind: 'failed', reason: 'spent' });
  });

  it('refuses tokens too long to be real', () => {
    expect(linkArrival(`#access_token=${'a'.repeat(9000)}&refresh_token=r`)).toStrictEqual({
      kind: 'failed',
      reason: 'spent',
    });
  });
});

describe('linkErrorCode', () => {
  it('names each failure for /sign-in?error=', () => {
    expect([linkErrorCode('here'), linkErrorCode('spent')]).toStrictEqual(['link-here', 'link-spent']);
  });
});
