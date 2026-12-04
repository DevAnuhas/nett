import { describe, expect, it, vi } from 'vitest';
import { CONFIRM_TYPES, confirmArrival, confirmEmailLink, confirmErrorCode } from './confirm-link.ts';
import type { VerifyTokenHash, Verified } from './confirm-link.ts';

const HASH = 'a1'.repeat(28);

/** A verifier that answers `verified` and records what it was asked. */
function answering(verified: Verified) {
  return vi.fn<VerifyTokenHash>(async () => verified);
}

describe('confirmArrival (the link, read in the browser)', () => {
  it('reads a link our emails make, keeping only a safe next', () => {
    expect([
      confirmArrival(`?token_hash=${HASH}&type=email`),
      confirmArrival(`?token_hash=pkce_${HASH}&type=email_change&next=%2Fplan`),
      confirmArrival(`?token_hash=${HASH}&type=recovery&next=%2F%2Fevil.example`),
      // A link the iPhone app asked for, opened in a browser (no app here): the marker changes nothing.
      confirmArrival(`?token_hash=${HASH}&type=email&via=app`),
    ]).toStrictEqual([
      { kind: 'link', tokenHash: HASH, type: 'email', next: '/' },
      { kind: 'link', tokenHash: `pkce_${HASH}`, type: 'email_change', next: '/plan' },
      { kind: 'link', tokenHash: HASH, type: 'recovery', next: '/' },
      { kind: 'link', tokenHash: HASH, type: 'email', next: '/' },
    ]);
  });

  it.each([
    ['no hash', '?type=email'],
    ['an empty hash', '?token_hash=&type=email'],
    ['a short hash', `?token_hash=${HASH.slice(2)}&type=email`],
    ['upper-case hex', `?token_hash=${HASH.toUpperCase()}&type=email`],
    ['a 6-digit code', '?token_hash=123456&type=email'],
    ['no type', `?token_hash=${HASH}`],
    ['a type no email of ours carries', `?token_hash=${HASH}&type=signup`],
    ['a made-up type', `?token_hash=${HASH}&type=admin`],
  ])('calls %s broken', (_name, search) => {
    expect(confirmArrival(search).kind).toBe('broken');
  });

  it('carries exactly the types the templates use', () => {
    expect(CONFIRM_TYPES).toStrictEqual(['email', 'recovery', 'invite', 'email_change']);
  });
});

describe('confirmEmailLink (the tap)', () => {
  it('hands the verified address and access token to "Continue as"', async () => {
    const verify = answering({ kind: 'session', accessToken: 'header.payload.sig', email: 'a@example.com' });
    await expect(confirmEmailLink(HASH, 'email', verify)).resolves.toStrictEqual({
      kind: 'tokens',
      accessToken: 'header.payload.sig',
      account: 'a@example.com',
    });
    expect(verify.mock.calls).toStrictEqual([[HASH, 'email']]);
  });

  it.each([
    ['a guess that cannot be a hash', '000000', 'email'],
    ['a hash with an unknown type', HASH, 'magiclink'],
    ['a value that is not text', 42, 'email'],
  ])('refuses %s without asking Auth', async (_name, hash, type) => {
    const verify = answering({ kind: 'refused' });
    await expect(confirmEmailLink(hash, type, verify)).resolves.toStrictEqual({
      kind: 'failed',
      reason: 'spent',
    });
    expect(verify).not.toHaveBeenCalled();
  });

  it('calls a used or expired token spent, and an outage unavailable (thrown or answered)', async () => {
    const thrown = vi.fn<VerifyTokenHash>(async () => {
      throw new Error('network');
    });
    await expect(
      Promise.all([
        confirmEmailLink(HASH, 'email', answering({ kind: 'refused' })),
        confirmEmailLink(HASH, 'email', answering({ kind: 'unavailable' })),
        confirmEmailLink(HASH, 'email', thrown),
      ]),
    ).resolves.toStrictEqual([
      { kind: 'failed', reason: 'spent' },
      { kind: 'failed', reason: 'unavailable' },
      { kind: 'failed', reason: 'unavailable' },
    ]);
  });

  it('says an email change waits for its other address; no session elsewhere is spent', async () => {
    await expect(
      Promise.all([
        confirmEmailLink(HASH, 'email_change', answering({ kind: 'no-session' })),
        confirmEmailLink(HASH, 'email', answering({ kind: 'no-session' })),
      ]),
    ).resolves.toStrictEqual([{ kind: 'confirmed' }, { kind: 'failed', reason: 'spent' }]);
  });

  it('refuses a session with no address: "Continue as" must name one', async () => {
    await expect(
      confirmEmailLink(HASH, 'email', answering({ kind: 'session', accessToken: 'x.y.z', email: null })),
    ).resolves.toStrictEqual({ kind: 'failed', reason: 'spent' });
  });

  it('maps failures to the sign-in page’s existing messages', () => {
    expect([confirmErrorCode('spent'), confirmErrorCode('unavailable')]).toStrictEqual([
      'link-spent',
      'link-unavailable',
    ]);
  });
});
