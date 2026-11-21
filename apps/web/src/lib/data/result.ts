import type { UiError } from '@/lib/ui-error';

/** What every Server Action returns. Plain data: safe to send to the client. */
export type ActionResult<T> = { ok: true; data: T } | { ok: false; error: UiError };
