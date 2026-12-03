import { describe, expect, it } from 'vitest';
import { linkArrival, linkErrorCode } from './link-arrival.ts';

const TOKENS =
  '#access_token=eyJhbGciOi.payload.sig&expires_at=1796000000&expires_in=3600&refresh_token=r3fr3sh&token_type=bearer&type=magiclink';

describe('linkArrival (what the email link brought to /auth/continue)', () => {
  it('keeps only the access token from a fragment that carries a whole session', () => {
    expect(linkArrival(TOKENS)).toStrictEqual({ kind: 'tokens', accessToken: 'eyJhbGciOi.payload.sig' });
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
