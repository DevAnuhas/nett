/**
 * Deleting an account (accountDeletion.deleteAccount, docs/DECISIONS.md D-107). Split out of
 * contracts.ts only to keep that file under the line limit; contracts.ts exports every name.
 * The web's Settings › Delete account and the iPhone app's API call the same use-case.
 */

/** What the first step switched off, per kind: counts only. */
export interface RevokedAccess {
  /** Phones that forwarded SMS (their tokens stop working). */
  devices: number;
  /** Personal access tokens for agents. */
  agentTokens: number;
  /** Apps connected through OAuth. */
  oauthGrants: number;
  /** Web push subscriptions (browsers). */
  pushSubscriptions: number;
  /** iPhone app push tokens. */
  apnsTokens: number;
}

/**
 * The outcome of a deletion that got past its first step (a failure in the first step throws, and
 * then nothing changed). Every step is safe to run again, so calling deleteAccount again finishes
 * a stopped deletion.
 */
export type DeleteAccountResult =
  | {
      /** The account is gone: Auth said so, or the auth user was checked and is no longer there. */
      status: 'deleted';
      revoked: RevokedAccess;
      /** Stored files (statements, receipt photos) Storage removed before the account went. */
      filesRemoved: number;
      /**
       * Files the sweep after the account went found and removed (an upload that was still
       * running): normally 0. Null when that sweep failed, so files may be left for an operator.
       */
      lateFilesRemoved: number | null;
      /**
       * Entries Supabase Auth's own audit log kept about the person (id, email, IP address) and
       * Nett removed. Null when that failed, so some may be left for an operator.
       */
      authLogRemoved: number | null;
    }
  | {
      /**
       * There was no account left to delete: another deletion of it (another tab, the iPhone app)
       * finished after this call's sign-in was checked. This call only finished the clean-up after
       * it: the late-file sweep and Auth's audit log, as above.
       */
      status: 'already_deleted';
      lateFilesRemoved: number | null;
      authLogRemoved: number | null;
    }
  | {
      /**
       * Phones, agents and alerts are off. Removing the stored files failed partway, so some may be
       * gone. The account, its sign-in and its ledger are all still there.
       */
      status: 'stopped';
      stoppedAt: 'files';
      revoked: RevokedAccess;
    }
  | {
      /**
       * Phones, agents and alerts are off and every stored file is gone. The account was checked
       * after Auth's answer and is still there, with its sign-in and its ledger.
       */
      status: 'stopped';
      stoppedAt: 'account';
      revoked: RevokedAccess;
      filesRemoved: number;
    }
  | {
      /**
       * Phones, agents and alerts are off and every stored file is gone. Auth was asked to delete
       * the account, its answer was lost, and whether the account is gone could not be checked:
       * never reported as still there. Trying again finishes it if it is not gone; if it is, the
       * person is signed out.
       */
      status: 'unconfirmed';
      revoked: RevokedAccess;
      filesRemoved: number;
    };
