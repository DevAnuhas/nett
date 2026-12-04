'use client';
import { useCallback } from 'react';
import { deleteAccountAction } from '@/lib/actions/account';
import { problemToast } from '@/lib/feedback/toasts';
import { DeleteAccountConfirm } from './delete-account-confirm';

/**
 * Delete account wired to the server. A deletion that went through never returns here: the action
 * redirects to the signed-out "deleted" page. A refusal, a deletion that stopped partway, or one
 * whose end could not be confirmed is a toast in its own words (what is gone, what is still here,
 * try again). What the person typed goes to the server, which checks the phrase again.
 */
export function DeleteAccountButton({ disabled }: { disabled: boolean }) {
  const handleDelete = useCallback(async (typed: string) => {
    const result = await deleteAccountAction(typed);
    if (!result.ok) problemToast(result.error);
  }, []);
  return <DeleteAccountConfirm disabled={disabled} onDelete={handleDelete} />;
}
