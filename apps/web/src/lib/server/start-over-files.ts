/**
 * After the web's Start over committed: the owner's stored statement files and receipt photos,
 * through the clean-up the app API shares (platform/start-over-files.ts). A failure is logged
 * (Start over and the owner, never a path) and recorded as `web.start_over_files`; the ledger is
 * already reset, and starting over again removes what is left.
 */
import 'server-only';
import { audit } from '@nett/server';
import type { Actor } from '@nett/server';
import { removeOwnerObjects } from '@nett/server/platform/demo-storage.ts';
import { removeStartOverFiles } from '@nett/server/platform/start-over-files.ts';
import { publicEnv, serverEnv } from '@/env';
import { getSql } from './db';
import { logServerError } from './log';

export async function removeStartOverFilesOnWeb(actor: Actor): Promise<void> {
  await removeStartOverFiles({
    ownerId: actor.userId,
    remove: async (userId) =>
      removeOwnerObjects(
        { url: publicEnv().NEXT_PUBLIC_SUPABASE_URL, secretKey: serverEnv().SUPABASE_SECRET_KEY },
        userId,
      ),
    record: async (detail) =>
      audit(getSql(), actor, { action: 'web.start_over_files', outcome: 'error', detail }),
    onError: (error) => {
      logServerError('web.start_over_files', error);
    },
  });
}
