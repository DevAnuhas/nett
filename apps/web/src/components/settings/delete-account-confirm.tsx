'use client';
import { DELETE_ACCOUNT_PHRASE } from '@/lib/settings/delete-account';
import { TypedConfirmButton } from './typed-confirm-button';

interface DeleteAccountConfirmProps {
  /** The demo cannot be deleted. */
  disabled: boolean;
  /**
   * Deletes the account, once "delete my account" was typed, with what was typed (the server checks
   * it again). The sheet stays busy until it settles.
   */
  onDelete: (typed: string) => Promise<void>;
}

/**
 * Delete account's button and its ConfirmSheet: destructive, and the button inside works only once
 * "delete my account" is typed. Every word is draft copy for the owner (D-107).
 */
export function DeleteAccountConfirm({ disabled, onDelete }: DeleteAccountConfirmProps) {
  return (
    <TypedConfirmButton
      label="Delete account"
      title="Delete your Nett account?"
      consequence="Everything listed above is deleted for good, and you are signed out everywhere. This can’t be undone."
      confirmLabel="Delete my account for good"
      typedPhrase={DELETE_ACCOUNT_PHRASE}
      disabled={disabled}
      onConfirm={onDelete}
    />
  );
}
