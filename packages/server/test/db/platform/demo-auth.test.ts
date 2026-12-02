/**
 * Demo sign-in is minted server side, and only ever for the demo workspace: a misconfigured demo
 * email that belongs to a real account, or an account GoTrue just created, gets no session.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MintedSignIn } from '../../../src/platform/auth-admin.ts';
import { demoSignIn } from '../../../src/platform/demo-auth.ts';
import { createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { outcomes } from './outcomes.ts';

function admin(minted: MintedSignIn) {
  const asked: string[] = [];
  return {
    asked,
    mintSignIn: async (email: string) => {
      asked.push(email);
      return minted;
    },
  };
}

async function signInAudit(userId: string): Promise<{ outcome: string }[]> {
  const rows = await testSql()<{ outcome: string }[]>`
    select outcome from nett.audit_log where owner_id = ${userId} and action = 'web.demo_sign_in' order by id`;
  return [...rows];
}

describe('demo sign-in', () => {
  let demo: TestUser;
  let real: TestUser;

  beforeAll(async () => {
    [demo, real] = await Promise.all([createTestUser('demo-auth'), createTestUser('demo-auth-real')]);
    await testSql()`update nett.profiles set is_demo = true where owner_id = ${demo.userId}`;
  });

  afterAll(async () => {
    await deleteTestUsers(demo, real);
  });

  it('hands over the one-time token for the demo workspace, audited', async () => {
    const fake = admin({ userId: demo.userId, tokenHash: 'synthetic-hash', verificationType: 'magiclink' });
    await expect(demoSignIn(testSql(), fake, 'demo@example.test')).resolves.toStrictEqual({
      tokenHash: 'synthetic-hash',
      type: 'magiclink',
    });
    expect(fake.asked).toStrictEqual(['demo@example.test']);
    await expect(signInAudit(demo.userId)).resolves.toStrictEqual([{ outcome: 'ok' }]);
  });

  it('refuses an account that is not the demo, and records the attempt in its audit log', async () => {
    const fake = admin({ userId: real.userId, tokenHash: 'must-not-leak', verificationType: 'magiclink' });
    await expect(outcomes([demoSignIn(testSql(), fake, 'someone@example.test')])).resolves.toStrictEqual([
      'permission_denied',
    ]);
    await expect(signInAudit(real.userId)).resolves.toStrictEqual([{ outcome: 'denied' }]);
  });

  it('refuses an account GoTrue just created for the email', async () => {
    const fake = admin({ userId: demo.userId, tokenHash: 'fresh', verificationType: 'signup' });
    await expect(outcomes([demoSignIn(testSql(), fake, 'demo@example.test')])).resolves.toStrictEqual([
      'permission_denied',
    ]);
  });

  it('passes an Admin API failure on', async () => {
    const failing = {
      mintSignIn: async (): Promise<MintedSignIn> => {
        throw new Error('auth admin generate link failed: 500');
      },
    };
    await expect(demoSignIn(testSql(), failing, 'demo@example.test')).rejects.toThrow('500');
  });
});
