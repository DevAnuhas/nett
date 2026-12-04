/**
 * Access-token claims as Supabase Auth mints them (D-111). Recorded from GoTrue v2.199.0 on the local
 * stack on 4 Dec 2026 for one synthetic user: a password sign-in, and an OAuth 2.1 client's token for
 * the same user through Auth's OAuth server (authorization code + PKCE). Both are signed with the same
 * project key and carry the same issuer, audience, role and a live session; the client's token adds
 * `client_id` and `scope`, and its `amr` method is `oauth_provider/authorization_code`. The same
 * token response's OIDC `id_token` is signed with that key too (getClaims accepts it), with the
 * client as its audience, `client_id`, and no role or session.
 *
 * Every call builds a fresh object (no shared mutable state between tests). Synthetic values only.
 */

export const SIGN_IN_USER_ID = '0fa449f8-3e78-42a9-90c7-7ee87359f613';
export const SIGN_IN_SESSION_ID = '00ff89ae-846c-4b6e-a299-3ec14821b69c';
export const OAUTH_SESSION_ID = '0837022a-fe38-4b72-8c7e-b6758f72c0da';
export const OAUTH_CLIENT_ID = '72e6417c-131a-42bc-9396-be0dba5672b7';
export const SIGN_IN_EMAIL = 'someone@example.com';

const ISSUED_AT = 1_796_380_777;

/** A person's own sign-in token's claims, with `overrides` applied. */
export function personClaims(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    iss: 'http://127.0.0.1:54321/auth/v1',
    sub: SIGN_IN_USER_ID,
    aud: 'authenticated',
    exp: ISSUED_AT + 3600,
    iat: ISSUED_AT,
    email: SIGN_IN_EMAIL,
    phone: '',
    app_metadata: { provider: 'email', providers: ['email'] },
    user_metadata: { email_verified: true },
    role: 'authenticated',
    aal: 'aal1',
    amr: [{ method: 'password', timestamp: ISSUED_AT }],
    session_id: SIGN_IN_SESSION_ID,
    is_anonymous: false,
    ...overrides,
  };
}

/** An MCP client's access token's claims for the same person (its own grant session). */
export function oauthClientClaims(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return personClaims({
    amr: [{ method: 'oauth_provider/authorization_code', timestamp: ISSUED_AT }],
    session_id: OAUTH_SESSION_ID,
    client_id: OAUTH_CLIENT_ID,
    scope: 'openid email',
    ...overrides,
  });
}

/** The OIDC id_token from the same OAuth token response (audience: the client). */
export function oauthIdTokenClaims(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    iss: 'http://127.0.0.1:54321/auth/v1',
    sub: SIGN_IN_USER_ID,
    aud: OAUTH_CLIENT_ID,
    exp: ISSUED_AT + 3600,
    iat: ISSUED_AT,
    auth_time: ISSUED_AT,
    email: SIGN_IN_EMAIL,
    email_verified: true,
    phone_number_verified: false,
    client_id: OAUTH_CLIENT_ID,
    ...overrides,
  };
}
