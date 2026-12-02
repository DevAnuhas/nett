/**
 * MCP bearer authentication (ARCHITECTURE.md §8.3, D-015). Two kinds of token:
 *
 * 1. Personal access tokens `nett_pat_…`: sha256 lookup (system.resolveAgentToken). Unknown,
 *    revoked and expired tokens all fail the same way.
 * 2. OAuth 2.1 access tokens issued by Supabase Auth's OAuth server: a JWT verified against the
 *    project JWKS (signature, issuer, audience `authenticated`, expiry, a `client_id` claim), then
 *    the user's active Nett grant for that client decides the scope. A plain Supabase session JWT
 *    (no client_id) is not an MCP credential.
 */
import { createRemoteJWKSet, errors as joseErrors, jwtVerify } from 'jose';
import type { JWTVerifyGetKey } from 'jose';
import { system } from '@nett/server';
import type { Sql } from '@nett/server';
import { AgentPrincipal } from './call.ts';

export interface OAuthConfig {
  /** Token issuer, e.g. https://<ref>.supabase.co/auth/v1 */
  issuer: string;
  /** Supabase access tokens carry aud 'authenticated'. */
  audience: string;
  /** Key set: createRemoteJWKSet(<issuer>/.well-known/jwks.json) in production. */
  jwks: JWTVerifyGetKey;
}

/**
 * OAuth config for Supabase Auth access tokens. `issuer` is the public auth URL tokens carry
 * (https://<ref>.supabase.co/auth/v1); `jwksUrl` may differ when the function reaches Auth through
 * an internal URL (local stack: http://kong:8000/auth/v1/.well-known/jwks.json).
 */
export function supabaseOAuth(issuer: string, jwksUrl = `${issuer}/.well-known/jwks.json`): OAuthConfig {
  return { issuer, audience: 'authenticated', jwks: createRemoteJWKSet(new URL(jwksUrl)) };
}

export interface AuthConfig {
  sql: Sql;
  /** Null disables OAuth (personal access tokens only). */
  oauth: OAuthConfig | null;
}

export type AuthResult =
  | { ok: true; principal: AgentPrincipal }
  /** error null = no credential presented (RFC 6750: challenge without an error code). */
  | { ok: false; error: 'invalid_token' | 'invalid_request' | null; description: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const JWT_SHAPE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/u;
const INVALID = 'The access token is invalid, revoked or expired.';

function fail(error: 'invalid_token' | 'invalid_request' | null, description: string): AuthResult {
  return { ok: false, error, description };
}

async function patPrincipal(sql: Sql, token: string): Promise<AuthResult> {
  const resolved = await system.resolveAgentToken(sql, token);
  if (resolved === null) return fail('invalid_token', INVALID);
  return {
    ok: true,
    principal: new AgentPrincipal(
      { type: 'agent_token', userId: resolved.userId, id: resolved.tokenId, label: resolved.tokenName },
      resolved.scope,
    ),
  };
}

/** Verified claims, or null when the JWT fails verification for any reason. */
async function verifiedClaims(oauth: OAuthConfig, token: string): Promise<Record<string, unknown> | null> {
  try {
    const verified = await jwtVerify(token, oauth.jwks, {
      issuer: oauth.issuer,
      audience: oauth.audience,
      // Asymmetric only: a shared-secret (HS*) token is never accepted, whatever its header says.
      algorithms: ['ES256', 'RS256', 'EdDSA'],
      requiredClaims: ['exp', 'sub'],
      clockTolerance: 5,
    });
    return verified.payload;
  } catch (error) {
    if (error instanceof joseErrors.JOSEError) return null;
    throw error;
  }
}

async function oauthPrincipal(sql: Sql, oauth: OAuthConfig, token: string): Promise<AuthResult> {
  const payload = await verifiedClaims(oauth, token);
  if (payload === null) return fail('invalid_token', INVALID);
  const { sub } = payload;
  const clientId: unknown = payload.client_id;
  if (typeof sub !== 'string' || !UUID.test(sub)) return fail('invalid_token', INVALID);
  if (typeof clientId !== 'string' || clientId.length === 0) {
    return fail('invalid_token', 'This is not an OAuth access token for an MCP client.');
  }
  if (payload.role !== undefined && payload.role !== 'authenticated') return fail('invalid_token', INVALID);
  const grant = await system.resolveOAuthGrant(sql, sub.toLowerCase(), clientId);
  if (grant === null) {
    return fail(
      'invalid_token',
      'No active Nett grant for this client. Connect it again to choose its access.',
    );
  }
  return {
    ok: true,
    principal: new AgentPrincipal(
      { type: 'oauth', userId: sub.toLowerCase(), id: clientId, label: grant.clientName ?? clientId },
      grant.scope,
    ),
  };
}

/** Authenticates the bearer credential of an MCP request. */
export async function authenticate(token: string | null, config: AuthConfig): Promise<AuthResult> {
  if (token === null) return fail(null, 'Authentication required.');
  if (token.startsWith('nett_pat_')) return patPrincipal(config.sql, token);
  if (config.oauth !== null && JWT_SHAPE.test(token)) return oauthPrincipal(config.sql, config.oauth, token);
  return fail('invalid_token', INVALID);
}
