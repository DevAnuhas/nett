/**
 * The one check, shared by the web session and the app API, that verified access-token claims are a
 * person's own sign-in (D-111). The claim shapes are what Supabase Auth minted on the local stack
 * (test/support/sign-in-tokens.ts): a sign-in and an OAuth client's token differ only in
 * `client_id`, `scope` and `amr`.
 */
import { anything, assert, property } from 'fast-check';
import { describe, expect, it } from 'vitest';
import { signInClaims } from '../../../src/platform/sign-in-claims.ts';
import {
  oauthClientClaims,
  oauthIdTokenClaims,
  personClaims,
  SIGN_IN_EMAIL,
  SIGN_IN_SESSION_ID,
  SIGN_IN_USER_ID,
} from '../../support/sign-in-tokens.ts';

const NOT_SIGN_IN = { ok: false, refusal: 'not_sign_in' } as const;
const INVALID = { ok: false, refusal: 'invalid' } as const;

describe('signInClaims: a person’s own sign-in passes', () => {
  it('gives the user, the session and the email', () => {
    expect(signInClaims(personClaims())).toStrictEqual({
      ok: true,
      userId: SIGN_IN_USER_ID,
      sessionId: SIGN_IN_SESSION_ID,
      email: SIGN_IN_EMAIL,
    });
  });

  it('takes every way a person signs in (email code or link, passkey): the method is not looked at', () => {
    // GoTrue's own names (v2.199.0): a passkey sign-in is `passkey`.
    for (const method of ['otp', 'magiclink', 'passkey', 'password']) {
      const token = { ...personClaims(), amr: [{ method, timestamp: 1_796_380_777 }] };
      expect(signInClaims(token)).toMatchObject({ ok: true, userId: SIGN_IN_USER_ID });
    }
  });

  it('lowercases the user id', () => {
    expect(signInClaims({ ...personClaims(), sub: SIGN_IN_USER_ID.toUpperCase() })).toMatchObject({
      ok: true,
      userId: SIGN_IN_USER_ID,
    });
  });

  it('accepts an audience list that includes authenticated (as jose does)', () => {
    expect(signInClaims({ ...personClaims(), aud: ['other', 'authenticated'] })).toMatchObject({ ok: true });
  });

  it('accepts is_anonymous false or absent', () => {
    const { is_anonymous: _dropped, ...noFlag } = personClaims();
    expect(signInClaims(noFlag)).toMatchObject({ ok: true });
  });

  it.each<[string, unknown]>([
    ['absent', undefined],
    ['empty', ''],
    ['not a string', 42],
    ['longer than 100 characters', 'x'.repeat(101)],
  ])('has no session id when the claim is %s', (_label, sessionId) => {
    expect(signInClaims({ ...personClaims(), session_id: sessionId })).toMatchObject({
      ok: true,
      sessionId: undefined,
    });
  });

  it('keeps a session id of exactly 100 characters', () => {
    const sessionId = 's'.repeat(100);
    expect(signInClaims({ ...personClaims(), session_id: sessionId })).toMatchObject({ ok: true, sessionId });
  });

  it.each<[string, unknown]>([
    ['absent', undefined],
    ['not a string', 7],
  ])('has no email when the claim is %s', (_label, email) => {
    expect(signInClaims({ ...personClaims(), email })).toMatchObject({ ok: true, email: null });
  });
});

describe('signInClaims: anything else is refused', () => {
  it('refuses an OAuth client’s access token, though everything else matches a sign-in', () => {
    expect(signInClaims(oauthClientClaims())).toStrictEqual(NOT_SIGN_IN);
  });

  it('refuses any token that carries client_id, whatever its value', () => {
    assert(
      property(
        anything().filter((value) => value !== undefined),
        (clientId) => {
          expect(signInClaims({ ...personClaims(), client_id: clientId })).toStrictEqual(NOT_SIGN_IN);
        },
      ),
    );
  });

  it('refuses an OAuth client’s token without its scope claim (client_id alone decides)', () => {
    const { scope: _scope, ...token } = oauthClientClaims();
    expect(signInClaims(token)).toStrictEqual(NOT_SIGN_IN);
  });

  it('refuses the OAuth token response’s id_token (signed with the same key)', () => {
    expect(signInClaims(oauthIdTokenClaims())).toStrictEqual(NOT_SIGN_IN);
  });

  it('would refuse an id_token even without client_id: it has no role, and its audience is the client', () => {
    expect(signInClaims(oauthIdTokenClaims({ client_id: undefined }))).toStrictEqual(NOT_SIGN_IN);
    expect(signInClaims(oauthIdTokenClaims({ client_id: undefined, role: 'authenticated' }))).toStrictEqual(
      NOT_SIGN_IN,
    );
  });

  it('refuses the anon key (no user)', () => {
    const anonKey = { iss: 'supabase-demo', role: 'anon', exp: 1_983_812_996 };
    expect(signInClaims(anonKey)).toStrictEqual(INVALID);
  });

  it('refuses an anonymous user’s session', () => {
    expect(signInClaims({ ...personClaims(), is_anonymous: true })).toStrictEqual(NOT_SIGN_IN);
  });

  it.each<[string, unknown]>([
    ['anon', 'anon'],
    ['service_role', 'service_role'],
    ['absent', undefined],
    ['not a string', true],
  ])('refuses the role %s', (_label, role) => {
    expect(signInClaims({ ...personClaims(), role })).toStrictEqual(NOT_SIGN_IN);
  });

  it.each<[string, unknown]>([
    ['another audience', 'anon'],
    ['an audience list without authenticated', ['anon', 'other']],
    ['an empty audience list', []],
    ['no audience', undefined],
    ['a look-alike', 'Authenticated'],
  ])('refuses %s', (_label, aud) => {
    expect(signInClaims({ ...personClaims(), aud })).toStrictEqual(NOT_SIGN_IN);
  });

  it.each<[string, unknown]>([
    ['absent', undefined],
    ['empty', ''],
    ['not a UUID', 'user-1'],
    ['not a string', 12_345],
  ])('refuses a user id that is %s', (_label, sub) => {
    expect(signInClaims({ ...personClaims(), sub })).toStrictEqual(INVALID);
  });

  it('calls a bad user id invalid before it looks at anything else (the app API’s order)', () => {
    expect(signInClaims({ ...oauthClientClaims(), sub: 'nope' })).toStrictEqual(INVALID);
  });
});
