'use server';
/**
 * Delete account (Settings, D-107): runs the shared accountDeletion.deleteAccount for the signed-in
 * person (lib/server/delete-account-steps.ts), then clears this browser's session and lands on the
 * signed-out "deleted" page. The typed confirmation is checked here too: the sheet is not the only
 * guard. Not through mutate(): the use-case spans several transactions, Storage and Auth, and
 * audits itself (`account.delete`).
 */
import { redirect, RedirectType } from 'next/navigation';
import type { ActionResult } from '@/lib/data/result';
import { getViewer } from '@/lib/data/viewer';
import { deleteAccountSteps } from '@/lib/server/delete-account-steps';
import { ACCOUNT_DELETED_PATH, deleteAccountFlow } from '@/lib/settings/delete-account';

export async function deleteAccountAction(typed: unknown): Promise<ActionResult<null>> {
  const result = await deleteAccountFlow(typed, deleteAccountSteps(await getViewer()));
  // Outside any try (redirect throws). A replace, so Back does not return to a signed-in Settings.
  if (result.ok) redirect(ACCOUNT_DELETED_PATH, RedirectType.replace);
  return result;
}
