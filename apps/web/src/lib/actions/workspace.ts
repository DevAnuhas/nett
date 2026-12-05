'use server';
/**
 * Start over (Settings): wipes the ledger through workspace.resetWorkspace from the first day the
 * person picked (the limit and the profile lock are the use-case's, shared with the app), then
 * removes the stored statement files and receipt photos after the commit
 * (lib/server/start-over-files.ts). The typed confirmation and the day are checked here too: the
 * sheet is not the only guard.
 */
import { workspace } from '@nett/server';
import type { Actor } from '@nett/server';
import type { ResetWorkspaceResult } from '@nett/server/contracts.ts';
import { mutate } from '@/lib/data/mutate';
import type { ActionResult } from '@/lib/data/result';
import { getViewer } from '@/lib/data/viewer';
import { removeStartOverFilesOnWeb } from '@/lib/server/start-over-files';
import { startOver, startOverRefusal } from '@/lib/settings/start-over';

/** `{ confirmation, trackFrom }`: what was typed, and the first day Nett counts afterwards. */
export async function startOverAction(input: unknown): Promise<ActionResult<ResetWorkspaceResult>> {
  let actor: Actor | null = null;
  return startOver(input, {
    reset: async (trackFrom) => {
      const viewer = await getViewer();
      actor = viewer.kind === 'user' ? viewer.actor : null;
      return mutate({
        action: 'start_over',
        real: async (ctx) => workspace.resetWorkspace(ctx, { trackFrom }),
        fixture: () => ({ trackFrom, deleted: {}, deletedTotal: 0 }),
        explain: startOverRefusal,
      });
    },
    afterReset: async () => {
      if (actor !== null) await removeStartOverFilesOnWeb(actor);
    },
  });
}
