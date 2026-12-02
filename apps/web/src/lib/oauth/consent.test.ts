import { describe, expect, it } from 'vitest';
import type { OAuthAuthorizationDetails } from '@supabase/supabase-js';
import { authorizationIdParam, consentView, safeRedirect } from './consent';

// oxlint-disable-next-line no-script-url -- the attack input whose refusal these tests prove
const SCRIPT_URL = 'javascript:alert(1)';

function details(client: Partial<OAuthAuthorizationDetails['client']> = {}): OAuthAuthorizationDetails {
  return {
    authorization_id: 'auth_7Kq2Lm9X',
    redirect_uri: 'https://assistant.example.com/callback',
    client: {
      id: '0b3f1c2e-0013-4000-8000-000000000001',
      name: 'Sample Assistant',
      uri: 'https://assistant.example.com/about',
      logo_uri: '',
      ...client,
    },
    user: { id: '0b3f1c2e-0000-4000-8000-000000000001', email: 'you@example.com' },
    scope: 'openid email',
  };
}

describe('authorizationIdParam', () => {
  it('accepts one opaque id', () => {
    expect(authorizationIdParam('auth_7Kq2Lm9X')).toBe('auth_7Kq2Lm9X');
    expect(authorizationIdParam('0b3f1c2e-0013-4000-8000-000000000001')).toBe(
      '0b3f1c2e-0013-4000-8000-000000000001',
    );
  });

  it('refuses missing, repeated or odd ids', () => {
    expect(authorizationIdParam()).toBeNull();
    expect(authorizationIdParam('')).toBeNull();
    expect(authorizationIdParam(['a', 'b'])).toBeNull();
    expect(authorizationIdParam('a b')).toBeNull();
    expect(authorizationIdParam('x'.repeat(300))).toBeNull();
  });
});

describe('consentView', () => {
  it('asks, naming the client, its site and the signed-in email', () => {
    expect(consentView(details())).toStrictEqual({
      kind: 'ask',
      request: {
        authorizationId: 'auth_7Kq2Lm9X',
        client: {
          id: '0b3f1c2e-0013-4000-8000-000000000001',
          name: 'Sample Assistant',
          host: 'assistant.example.com',
        },
        email: 'you@example.com',
      },
    });
  });

  it('falls back to the site, then to a plain name, when the client has no name', () => {
    expect(consentView(details({ name: '' }))).toMatchObject({
      request: { client: { name: 'assistant.example.com' } },
    });
    expect(consentView(details({ name: ' ', uri: 'not a url' }))).toMatchObject({
      request: { client: { name: 'An app', host: null } },
    });
  });

  it('goes straight back when the owner already agreed', () => {
    expect(consentView({ redirect_url: 'https://assistant.example.com/callback?code=abc' })).toStrictEqual({
      kind: 'return',
      url: 'https://assistant.example.com/callback?code=abc',
    });
  });

  it('refuses to send anyone to a non-web address', () => {
    expect(consentView({ redirect_url: SCRIPT_URL })).toStrictEqual({ kind: 'invalid' });
  });
});

describe('safeRedirect', () => {
  it('allows https and plain http (local MCP clients listen on localhost)', () => {
    expect(safeRedirect('https://assistant.example.com/cb?code=1')).toBe(
      'https://assistant.example.com/cb?code=1',
    );
    expect(safeRedirect('http://localhost:33418/callback?code=1')).toBe(
      'http://localhost:33418/callback?code=1',
    );
  });

  it('refuses scripts, data and relative addresses', () => {
    expect(safeRedirect(SCRIPT_URL)).toBeNull();
    expect(safeRedirect('data:text/html,hi')).toBeNull();
    expect(safeRedirect('/callback')).toBeNull();
    expect(safeRedirect('')).toBeNull();
  });
});
