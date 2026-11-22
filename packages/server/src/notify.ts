/** Owner: platform builder. Notification outbox. Engine/planning enqueue; the dispatcher sends web push. ARCHITECTURE.md §8.4 */
import type { Ctx } from './db.ts';
import { NettError } from './errors.ts';

export interface NotificationInput {
  kind: 'question' | 'digest' | 'cash_check' | 'payday' | 'fd_maturity' | 'import' | 'alert';
  title: string;
  body: string; // no SMS bodies, no full account numbers
  url: string; // in-app path, e.g. questionUrl(id) from @nett/core
  dedupeKey?: string;
}

export const NOTIFICATION_KINDS: readonly NotificationInput['kind'][] = [
  'question',
  'digest',
  'cash_check',
  'payday',
  'fd_maturity',
  'import',
  'alert',
];

export const NOTIFICATION_LIMITS = { title: 120, body: 500, url: 300, dedupeKey: 200 } as const;

// oxlint-disable-next-line no-control-regex -- control characters are exactly what is rejected
const CONTROL = /[\u0000-\u0008\u000B-\u001F\u007F]/u;

/**
 * Defence in depth for "no full account numbers": any run of 8+ digits (account and card numbers;
 * amounts are always formatted with separators) and spaced 4x4 card numbers keep the last 4 only.
 */
export function maskAccountNumbers(text: string): string {
  return text
    .replaceAll(/\b\d{4}(?: \d{4}){2,3}\b/gu, (m) => `••••${m.replaceAll(' ', '').slice(-4)}`)
    .replaceAll(/\d{8,}/gu, (m) => `••••${m.slice(-4)}`);
}

/** An in-app path: '/…', never protocol-relative ('//host') or a backslash trick ('/\host'). */
export function isInAppPath(url: string): boolean {
  return /^\/(?![/\\])[^\s]*$/u.test(url) && url.length <= NOTIFICATION_LIMITS.url && !CONTROL.test(url);
}

function cleanText(value: string, what: string, max: number): string {
  const text = maskAccountNumbers(value.trim().replaceAll(/\s+/gu, ' '));
  if (text.length === 0) throw new NettError('invalid_input', `notification ${what} is required`);
  if (CONTROL.test(text)) {
    throw new NettError('invalid_input', `notification ${what} contains control characters`);
  }
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** Inserts into nett.notifications in the caller's transaction. Never sends inline. */
export async function enqueueNotification(ctx: Ctx, n: NotificationInput): Promise<void> {
  if (!NOTIFICATION_KINDS.includes(n.kind)) throw new NettError('invalid_input', 'unknown notification kind');
  if (!isInAppPath(n.url)) throw new NettError('invalid_input', 'notification url must be an in-app path');
  const dedupeKey = n.dedupeKey === undefined ? null : n.dedupeKey.trim();
  if (dedupeKey !== null && (dedupeKey.length === 0 || dedupeKey.length > NOTIFICATION_LIMITS.dedupeKey)) {
    throw new NettError('invalid_input', 'invalid notification dedupe key');
  }
  await ctx.tx`
    insert into nett.notifications (owner_id, kind, title, body, url, dedupe_key, created_at)
    values (${ctx.userId}, ${n.kind}, ${cleanText(n.title, 'title', NOTIFICATION_LIMITS.title)},
            ${cleanText(n.body, 'body', NOTIFICATION_LIMITS.body)}, ${n.url}, ${dedupeKey}, ${ctx.now})
    on conflict (owner_id, dedupe_key) where dedupe_key is not null do nothing`;
}
