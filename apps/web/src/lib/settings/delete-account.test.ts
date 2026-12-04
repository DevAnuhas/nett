import { describe, expect, it, vi } from 'vitest';
import { NettError } from '@nett/server/errors.ts';
import type { DeleteAccountResult } from '@nett/server/contracts.ts';
import type { ActionResult } from '@/lib/data/result';
import type { UiError } from '@/lib/ui-error';
import { DELETE_ACCOUNT_PHRASE, deleteAccountFlow, deleteStepLogScope } from './delete-account';
import type { DeleteAccountSteps } from './delete-account';

const REVOKED = { devices: 1, agentTokens: 0, oauthGrants: 0, pushSubscriptions: 1, apnsTokens: 0 };
const DELETED: DeleteAccountResult = {
  status: 'deleted',
  revoked: REVOKED,
  filesRemoved: 3,
  lateFilesRemoved: 0,
  authLogRemoved: 4,
};

async function nothing(): Promise<void> {
  // Clearing the cookies works.
}

function steps(run: DeleteAccountSteps['run'], signOut: DeleteAccountSteps['signOut'] = nothing) {
  return {
    run: vi.fn<DeleteAccountSteps['run']>(run),
    signOut: vi.fn<DeleteAccountSteps['signOut']>(signOut),
    log: vi.fn<DeleteAccountSteps['log']>(),
  };
}

/** The error a result carries, or null when it succeeded. */
function errorOf<T>(result: ActionResult<T>): UiError | null {
  return result.ok ? null : result.error;
}

/** Where a deletion that went through lands, or 'not deleted'. */
function landingOf(result: ActionResult<{ landing: string }>): string {
  return result.ok ? result.data.landing : 'not deleted';
}

describe('delete account: the server steps', () => {
  it('hands the deletion exactly what the person typed: the server checks the phrase, not the screen', async () => {
    const s = steps(async () => DELETED);
    await deleteAccountFlow(' Delete my account', s);
    expect(s.run.mock.calls).toStrictEqual([[' Delete my account']]);
  });

  it('shows the server’s refusal of another phrase as nothing deleted, and does not log it', async () => {
    const s = steps(async () => {
      throw new NettError('invalid_input', `Type ${DELETE_ACCOUNT_PHRASE} to confirm.`);
    });
    const error = errorOf(await deleteAccountFlow('delete', s));
    expect({
      code: error?.code,
      title: error?.title,
      message: error?.message,
      signedOut: s.signOut.mock.calls.length,
      logged: s.log.mock.calls.length,
    }).toStrictEqual({
      code: 'invalid_input',
      title: 'Nothing was deleted',
      message: 'Type delete my account to confirm.',
      signedOut: 0,
      logged: 0,
    });
  });

  it('deletes, then clears this browser’s session', async () => {
    const order: string[] = [];
    const s = steps(
      async () => {
        order.push('run');
        return DELETED;
      },
      async () => {
        order.push('signOut');
      },
    );
    await expect(deleteAccountFlow('Delete my account', s)).resolves.toStrictEqual({
      ok: true,
      data: { landing: '/account-deleted' },
    });
    expect(order).toStrictEqual(['run', 'signOut']);
  });

  it('signs this browser out too when another tab or device finished deleting first', async () => {
    const s = steps(async () => ({ status: 'already_deleted', lateFilesRemoved: 0, authLogRemoved: 0 }));
    const result = await deleteAccountFlow(DELETE_ACCOUNT_PHRASE, s);
    expect({ result, signedOut: s.signOut.mock.calls.length }).toStrictEqual({
      result: { ok: true, data: { landing: '/account-deleted' } },
      signedOut: 1,
    });
  });

  it('lands on the page that says a file may be left when the sweep after the account failed', async () => {
    const swept = steps(async () => DELETED);
    const sweepFailed = steps(async () => ({ ...DELETED, lateFilesRemoved: null }));
    const raced = steps(async () => ({
      status: 'already_deleted',
      lateFilesRemoved: null,
      authLogRemoved: 0,
    }));
    const landings = await Promise.all(
      [swept, sweepFailed, raced].map(async (s) =>
        landingOf(await deleteAccountFlow(DELETE_ACCOUNT_PHRASE, s)),
      ),
    );
    expect(landings).toStrictEqual([
      '/account-deleted',
      '/account-deleted/files-left',
      '/account-deleted/files-left',
    ]);
  });

  it('says it could not confirm, never “still here”, when Auth’s answer was lost and the check failed; keeps the session', async () => {
    const s = steps(async () => ({ status: 'unconfirmed', revoked: REVOKED, filesRemoved: 2 }));
    const error = errorOf(await deleteAccountFlow(DELETE_ACCOUNT_PHRASE, s));
    expect({
      title: error?.title,
      retryable: error?.retryable,
      says: [
        error?.message.includes('your files are deleted'),
        error?.message.includes('couldn’t confirm'),
        error?.message.includes('Try again'),
        error?.message.includes('signed out'),
      ],
      stillHere: error?.message.includes('still here'),
      signedOut: s.signOut.mock.calls.length,
    }).toStrictEqual({
      title: 'Nett couldn’t confirm your account is deleted',
      retryable: true,
      says: [true, true, true, true],
      stillHere: false,
      signedOut: 0,
    });
  });

  it('still reports the deletion when clearing the cookies fails, and logs it', async () => {
    const s = steps(
      async () => DELETED,
      async () => {
        throw new Error('cookies unavailable');
      },
    );
    await expect(deleteAccountFlow(DELETE_ACCOUNT_PHRASE, s)).resolves.toStrictEqual({
      ok: true,
      data: { landing: '/account-deleted' },
    });
    expect(s.log.mock.calls.map(([scope]) => scope)).toStrictEqual(['web.delete_account.sign_out']);
  });

  it('says what is gone and what is still here when a deletion stops, and keeps the session', async () => {
    const atFiles = steps(async () => ({ status: 'stopped', stoppedAt: 'files', revoked: REVOKED }));
    const atAccount = steps(async () => ({
      status: 'stopped',
      stoppedAt: 'account',
      revoked: REVOKED,
      filesRemoved: 2,
    }));
    const files = errorOf(await deleteAccountFlow(DELETE_ACCOUNT_PHRASE, atFiles));
    const account = errorOf(await deleteAccountFlow(DELETE_ACCOUNT_PHRASE, atAccount));
    expect({
      titles: [files?.title, account?.title],
      retryable: [files?.retryable, account?.retryable],
      filesSays: files?.message.includes('some of your files may already be gone'),
      accountSays: account?.message.includes('your files are deleted'),
      stillHere: [files?.message, account?.message].map((m) =>
        m?.includes('Your account and your ledger are still here'),
      ),
      signedOut: [atFiles.signOut.mock.calls.length, atAccount.signOut.mock.calls.length],
    }).toStrictEqual({
      titles: ['Your account isn’t deleted yet', 'Your account isn’t deleted yet'],
      retryable: [true, true],
      filesSays: true,
      accountSays: true,
      stillHere: [true, true],
      signedOut: [0, 0],
    });
  });

  it('says nothing was deleted when the first step fails, and refuses the demo in its own words', async () => {
    const outage = steps(async () => {
      throw new Error('connection refused');
    });
    const demo = steps(async () => {
      throw new NettError('permission_denied', 'The demo workspace cannot be deleted');
    });
    const down = errorOf(await deleteAccountFlow(DELETE_ACCOUNT_PHRASE, outage));
    const refused = errorOf(await deleteAccountFlow(DELETE_ACCOUNT_PHRASE, demo));
    expect({
      down: [down?.title, down?.retryable],
      refused: [refused?.code, refused?.message],
      logged: [outage.log.mock.calls.length, demo.log.mock.calls.length],
    }).toStrictEqual({
      down: ['Nothing was deleted', true],
      refused: ['permission_denied', 'The demo workspace can’t be deleted.'],
      logged: [1, 0],
    });
  });
});

describe('delete account: the server log', () => {
  it('names the owner only for a step that can concern an account already gone, so an operator can finish it', () => {
    const owner = '6f1c2b8e-0d4a-4c1e-9b7a-3e5d2f1a0c9b';
    expect(
      (['files', 'account', 'confirm', 'auth_log', 'late_files'] as const).map((step) =>
        deleteStepLogScope(owner, step),
      ),
    ).toStrictEqual([
      'account.delete.files',
      'account.delete.account',
      `account.delete.confirm owner=${owner}`,
      `account.delete.auth_log owner=${owner}`,
      `account.delete.late_files owner=${owner}`,
    ]);
  });
});
