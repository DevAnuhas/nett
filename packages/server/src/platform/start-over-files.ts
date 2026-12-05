/**
 * After Start over committed: the owner's stored statement files and receipt photos, for the web's
 * action and the app API's route alike (workspace.ts: the reset itself never touches Storage).
 *
 * A failure is reported, never answered: the reset has happened, the caller says so, and starting
 * over again removes what is left. It is traceable on both sides: one log line names Start over and
 * the owner (never a path or a file's content), and one outcome row (outcome `error`, detail
 * `{ error }`) follows the reset's own rows in the activity log. That row is also what the daily
 * clean-up reads: it tries the removal again for files stored before the row (storage-sweep.ts,
 * docs/DECISIONS.md D-119), so its action names and detail are part of that contract.
 */

/** Why the stored files stayed: the outcome row's `error`. */
export type FilesStayed = 'no_storage_key' | 'storage_failed';

export interface StartOverFiles {
  ownerId: string;
  /** Removes every object under the owner's folder (removeOwnerObjects); null without a Storage key. */
  remove: ((userId: string) => Promise<number>) | null;
  /** Writes the outcome row, as the caller's actor and action ('web.start_over_files', …). */
  record: (detail: { error: FilesStayed }) => Promise<void>;
  /** The log (the web's logServerError, the edge function's onError). */
  onError: (error: unknown) => void;
}

/** Removes the owner's stored files. Returns why they stayed, or null when they went. Never throws. */
export async function removeStartOverFiles(opts: StartOverFiles): Promise<FilesStayed | null> {
  let stayed: { error: FilesStayed; reason: string } | null = null;
  if (opts.remove === null) {
    stayed = { error: 'no_storage_key', reason: 'no Storage key' };
  } else {
    try {
      await opts.remove(opts.ownerId);
    } catch (error) {
      stayed = { error: 'storage_failed', reason: error instanceof Error ? error.message : 'unknown cause' };
    }
  }
  if (stayed === null) return null;
  opts.onError(new Error(`start over: the stored files of ${opts.ownerId} stayed (${stayed.reason})`));
  try {
    await opts.record({ error: stayed.error });
  } catch (error) {
    opts.onError(error);
  }
  return stayed.error;
}
