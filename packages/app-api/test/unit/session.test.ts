/**
 * sessionLiveness: whether a verified token's session is still live (D-090), with the database's
 * answer stubbed. Fail closed, never destructively: no session or an ended one is signed out; a
 * question the database cannot answer is unknown (the handler answers 503, never 401).
 */
import { describe, expect, it } from 'vitest';
import { sessionLiveness } from '../../src/session.ts';

/** The session id `authenticateApp` hands over: the token's `session_id` (none: `undefined`). */
const SESSION = 'f1e2d3c4-b5a6-4978-8a9b-0c1d2e3f4a5b';

describe('sessionLiveness', () => {
  it('is signed out, without asking the database, when the token names no session', async () => {
    const asked: string[] = [];
    const result = await sessionLiveness(undefined, async (id) => {
      asked.push(id);
      return true;
    });
    expect({ result, asked }).toStrictEqual({ result: { kind: 'signed-out' }, asked: [] });
  });

  it('is active when the database says the session is live, asking about that session only', async () => {
    const asked: string[] = [];
    const result = await sessionLiveness(SESSION, async (id) => {
      asked.push(id);
      return true;
    });
    expect({ result, asked }).toStrictEqual({ result: { kind: 'active' }, asked: [SESSION] });
  });

  it('is signed out when the session has ended', async () => {
    await expect(sessionLiveness(SESSION, async () => false)).resolves.toStrictEqual({
      kind: 'signed-out',
    });
  });

  it('is unknown, carrying the cause, when the database cannot answer', async () => {
    const cause = new Error('connect ECONNREFUSED');
    await expect(
      sessionLiveness(SESSION, async () => {
        throw cause;
      }),
    ).resolves.toStrictEqual({ kind: 'unknown', cause });
  });
});
