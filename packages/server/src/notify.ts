/** Owner: platform builder. Notification outbox. Engine/planning enqueue; the dispatcher sends web push. ARCHITECTURE.md §8.4 */
import type { Ctx } from './db.ts';
import { notImplementedAsync } from './errors.ts';

export interface NotificationInput {
  kind: 'question' | 'digest' | 'cash_check' | 'payday' | 'fd_maturity' | 'import' | 'alert';
  title: string;
  body: string; // no SMS bodies, no full account numbers
  url: string; // in-app path, e.g. '/questions/<id>'
  dedupeKey?: string;
}

/** Inserts into nett.notifications in the caller's transaction. Never sends inline. */
export async function enqueueNotification(_ctx: Ctx, _n: NotificationInput): Promise<void> {
  return notImplementedAsync('enqueueNotification');
}
