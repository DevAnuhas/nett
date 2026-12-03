/**
 * The signed-in user comes from a verified access token whose session still exists (D-046,
 * hardened): a token outlives its session by up to an hour, so its signature alone is not enough.
 */
import { describe, expect, it } from 'vitest';
import { activeSessionUser } from './session.ts';

const CLAIMS = { sub: 'user-1', email: 'someone@example.com', session_id: 'session-1' };

function checker(answer: boolean | Error) {
  const asked: string[] = [];
  return {
    asked,
    isActive: async (sessionId: string): Promise<boolean> => {
      asked.push(sessionId);
      if (answer instanceof Error) throw answer;
      return answer;
    },
  };
}

describe('activeSessionUser', () => {
  it('gives the user while their session exists, asking about that session', async () => {
    const live = checker(true);
    await expect(activeSessionUser(CLAIMS, live.isActive)).resolves.toStrictEqual({
      userId: 'user-1',
      email: 'someone@example.com',
      sessionId: 'session-1',
    });
    expect(live.asked).toStrictEqual(['session-1']);
  });

  it('signs out a token whose session was ended (a link tapped, Sign out)', async () => {
    await expect(activeSessionUser(CLAIMS, checker(false).isActive)).resolves.toBeNull();
  });

  it('signs out when the database cannot say: it fails closed', async () => {
    await expect(
      activeSessionUser(
        CLAIMS,
        checker(new Error('function nett.session_is_active does not exist')).isActive,
      ),
    ).resolves.toBeNull();
  });

  it.each([
    ['no session id', { sub: 'user-1' }],
    ['an empty session id', { sub: 'user-1', session_id: '' }],
    ['no user', { session_id: 'session-1' }],
  ])('signs out a token with %s, without asking', async (_label, claims) => {
    const never = checker(true);
    await expect(activeSessionUser(claims, never.isActive)).resolves.toBeNull();
    expect(never.asked).toStrictEqual([]);
  });

  it('reads a missing email as none', async () => {
    const user = await activeSessionUser({ sub: 'user-1', session_id: 'session-1' }, checker(true).isActive);
    expect(user?.email).toBeNull();
  });
});
