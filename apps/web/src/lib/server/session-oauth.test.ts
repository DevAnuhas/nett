/**
 * Review of account deletion (D-107): a web session is the only credential that may delete an
 * account, so the web session check must take only a person's own sign-in session.
 *
 * Supabase Auth's OAuth 2.1 server signs an MCP client's access token with the same project keys
 * as a browser session, with `aud: authenticated`, `role: authenticated`, a `session_id` (a real,
 * live auth.sessions row: the grant's refresh session) and a `client_id`. getClaims verifies only
 * the signature, and sessionCheck asks only whether the session is live, so a connected agent app
 * (even one granted `read`) can put its access token in the `sb-…-auth-token` cookie and be
 * signed in to the web app as the person: Settings › Delete account included. The app API
 * (packages/app-api/src/auth.ts actorFromClaims) and MCP (packages/mcp/src/auth.ts) already tell
 * the two apart; the web must refuse the same tokens the app API refuses.
 */
import { describe, expect, it } from 'vitest';
import { sessionCheck } from './session.ts';

const PERSON = {
  sub: '7d1c2a4e-0b5f-4c86-9a3e-2f6b8d0c1e47',
  email: 'someone@example.com',
  session_id: 'b3e1f0a2-6c4d-4e8f-9a1b-5d7c3e2f0a96',
  role: 'authenticated',
  aud: 'authenticated',
};

const verified = (claims: Record<string, unknown>) => ({ data: { claims }, error: null });
const live = async (): Promise<boolean> => true;

describe('the web session check takes only a sign-in session', () => {
  it('still signs in the person with their own session (control)', async () => {
    await expect(sessionCheck(verified(PERSON), live)).resolves.toMatchObject({ kind: 'active' });
  });

  it('refuses an OAuth client’s access token (it carries client_id), even with a live session', async () => {
    const agentApp = { ...PERSON, client_id: 'sample-mcp-client' };
    await expect(sessionCheck(verified(agentApp), live)).resolves.toStrictEqual({ kind: 'signed-out' });
  });
});
