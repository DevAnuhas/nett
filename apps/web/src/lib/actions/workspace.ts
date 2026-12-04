'use server';
/**
 * Start over (Settings): wipes the ledger through workspace.resetWorkspace, counting from the first
 * of this month, then removes the stored statement files and receipt photos (after the commit).
 * The typed confirmation is checked here too: the dialog is not the only guard.
 */
import { access, workspace } from '@nett/server';
import type { ResetWorkspaceResult } from '@nett/server/contracts.ts';
import { removeOwnerObjects } from '@nett/server/platform/demo-storage.ts';
import { publicEnv, serverEnv } from '@/env';
import { mutate } from '@/lib/data/mutate';
import type { ActionResult } from '@/lib/data/result';
import { getViewer } from '@/lib/data/viewer';
import { logServerError } from '@/lib/server/log';
import { startOver } from '@/lib/settings/start-over';

/** After the wipe committed: the owner's stored files. A failure is logged; the ledger is already reset. */
async function removeFiles(userId: string): Promise<void> {
  try {
    await removeOwnerObjects(
      { url: publicEnv().NEXT_PUBLIC_SUPABASE_URL, secretKey: serverEnv().SUPABASE_SECRET_KEY },
      userId,
    );
  } catch (error) {
    logServerError('web.start_over.files', error);
  }
}

export async function startOverAction(typed: unknown): Promise<ActionResult<ResetWorkspaceResult>> {
  let userId: string | null = null;
  return startOver(typed, {
    reset: async () => {
      const viewer = await getViewer();
      userId = viewer.kind === 'user' ? viewer.actor.userId : null;
      return mutate({
        action: 'start_over',
        real: async (ctx) => {
          const profile = await access.getProfile(ctx);
          return workspace.resetWorkspace(ctx, {
            trackFrom: workspace.defaultTrackFrom(ctx.now, profile.timeZone),
          });
        },
        fixture: () => ({ trackFrom: `${viewer.today.slice(0, 7)}-01`, deleted: {}, deletedTotal: 0 }),
      });
    },
    afterReset: async () => {
      if (userId !== null) await removeFiles(userId);
    },
  });
}
