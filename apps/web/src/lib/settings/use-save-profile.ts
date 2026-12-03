'use client';
import { useCallback } from 'react';
import { updateProfileAction } from '@/lib/actions/settings';
import { problemToast, showToast } from '@/lib/feedback/toasts';
import { useActionStatus } from '@/lib/feedback/use-action-status';
import type { ActionStatus } from '@/lib/feedback/use-action-status';
import { profilePatch } from './profile';

/**
 * Saves the profile form: checks the fields, saves, and says how it went in a toast, while the
 * Save button shows busy and then done (ActionButton).
 */
export function useSaveProfile(): { status: ActionStatus; save: (data: FormData) => void } {
  const { status, run } = useActionStatus();
  const save = useCallback(
    (data: FormData) => {
      const patch = profilePatch(data);
      if (patch === null) {
        showToast('Check the details', 'The alert threshold is a whole number of rupees.');
        return;
      }
      run(async () => {
        const result = await updateProfileAction(patch);
        if (result.ok) showToast('Profile saved');
        else problemToast(result.error);
        return result.ok;
      });
    },
    [run],
  );
  return { status, save };
}
