'use client';
import { useCallback } from 'react';
import { deleteAccountAction } from '@/lib/actions/account';
import { problemToast } from '@/lib/feedback/toasts';
import { DELETE_ACCOUNT_PHRASE } from '@/lib/settings/delete-account';
import { DeleteAccountConfirm } from './delete-account-confirm';

/**
 * Delete account wired to the server. A deletion that went through never returns here: the action
 * redirects to the signed-out "deleted" page. A refusal, or a deletion that stopped partway, is a
 * toast in its own words (what is gone, what is still here, try again). The sheet hands over no
 * text, so the phrase is sent as such: the action still refuses any call without it.
 */
export function DeleteAccountButton({ disabled }: { disabled: boolean }) {
  const handleDelete = useCallback(async () => {
    const result = await deleteAccountAction(DELETE_ACCOUNT_PHRASE);
    if (!result.ok) problemToast(result.error);
  }, []);
  return <DeleteAccountConfirm disabled={disabled} onDelete={handleDelete} />;
}
