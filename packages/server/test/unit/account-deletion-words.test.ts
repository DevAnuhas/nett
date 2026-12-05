/**
 * Delete account's words (account-deletion-words.ts), shared by the web and the app API: each
 * outcome's heading and sentences, and the log line's scope for a failed step.
 */
import { describe, expect, it } from 'vitest';
import type { DeleteAccountStep } from '../../src/account-deletion.ts';
import {
  NOTHING_DELETED,
  UNCONFIRMED_WORDS,
  deleteStepLogScope,
  stoppedWords,
} from '../../src/account-deletion-words.ts';
import { DELETE_ACCOUNT_PHRASE } from '../../src/typed-confirmation.ts';

describe('delete account words', () => {
  it('asks for the phrase the deletion checks, in the words its refusal uses', () => {
    expect(NOTHING_DELETED.invalid_input.message).toBe(`Type ${DELETE_ACCOUNT_PHRASE} to confirm.`);
  });

  it('says what is gone and what is still here for each step a deletion can stop at', () => {
    const [files, account] = [stoppedWords('files'), stoppedWords('account')];
    expect([files.title, account.title]).toStrictEqual([
      'Your account isn’t deleted yet',
      'Your account isn’t deleted yet',
    ]);
    expect(files.message).toContain('some of your files may already be gone');
    expect(account.message).toContain('your files are deleted');
    for (const words of [files, account]) {
      expect(words.message).toContain('Your account and your ledger are still here. Try again to finish.');
    }
  });

  it('never says the account is still here when the deletion could not be confirmed', () => {
    expect(UNCONFIRMED_WORDS.message).not.toContain('still here');
    expect(UNCONFIRMED_WORDS.message).toContain('Try again');
  });

  it('names the owner only for steps that can concern an account already gone', () => {
    const user = '0b9f2c1e-4d5a-4f6b-8c7d-9e0f1a2b3c4d';
    const steps: DeleteAccountStep[] = ['files', 'account', 'confirm', 'auth_log', 'late_files'];
    expect(steps.map((step) => deleteStepLogScope(user, step))).toStrictEqual([
      'account.delete.files',
      'account.delete.account',
      `account.delete.confirm owner=${user}`,
      `account.delete.auth_log owner=${user}`,
      `account.delete.late_files owner=${user}`,
    ]);
  });
});
