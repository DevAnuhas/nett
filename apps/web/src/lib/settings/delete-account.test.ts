import { describe, expect, it, vi } from 'vitest';
import { NettError } from '@nett/server/errors.ts';
import type { DeleteAccountResult } from '@nett/server/contracts.ts';
import type { ActionResult } from '@/lib/data/result';
import type { UiError } from '@/lib/ui-error';
import { DELETE_ACCOUNT_PHRASE, deleteAccountFlow, isDeleteAccountConfirmation } from './delete-account';
import type { DeleteAccountSteps } from './delete-account';

const REVOKED = { devices: 1, agentTokens: 0, oauthGrants: 0, pushSubscriptions: 1, apnsTokens: 0 };
const DELETED: DeleteAccountResult = {
  status: 'deleted',
  revoked: REVOKED,
  filesRemoved: 3,
  lateFilesRemoved: 0,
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
function errorOf(result: ActionResult<null>): UiError | null {
  return result.ok ? null : result.error;
}

describe('delete account: typed confirmation', () => {
  it('takes the phrase in any case and spacing, and nothing else', () => {
    expect([
      isDeleteAccountConfirmation(DELETE_ACCOUNT_PHRASE),
      isDeleteAccountConfirmation(' Delete  my account '),
      isDeleteAccountConfirmation('delete account'),
      isDeleteAccountConfirmation('start over'),
      isDeleteAccountConfirmation(''),
      isDeleteAccountConfirmation(null),
      isDeleteAccountConfirmation(['delete my account']),
    ]).toStrictEqual([true, true, false, false, false, false, false]);
  });
});

describe('delete account: the server steps', () => {
  it('runs nothing without the phrase', async () => {
    const s = steps(async () => DELETED);
    const result = await deleteAccountFlow('delete', s);
    expect([errorOf(result)?.code, s.run.mock.calls.length]).toStrictEqual(['invalid_input', 0]);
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
    await expect(deleteAccountFlow('Delete my account', s)).resolves.toStrictEqual({ ok: true, data: null });
    expect(order).toStrictEqual(['run', 'signOut']);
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
      data: null,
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
