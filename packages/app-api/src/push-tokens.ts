/**
 * APNs device tokens of the iPhone app (docs/ios/ARCHITECTURE.md §8), stored in nett.apns_tokens
 * (migration 20261204100000). The table's guard trigger refuses the demo workspace and an 11th
 * token; its take-over trigger removes the same token from any other owner. Nothing is sent from
 * here: apns.ts sends, behind NETT_APNS=on, once the dispatcher is wired (docs/ios/PUSH.md).
 */
import { maybeOne, one } from '@nett/server/db.ts';
import type { Ctx } from '@nett/server/db.ts';
import { NettError } from '@nett/server/errors.ts';
import { sqlState } from './errors.ts';
import { PUSH_TOKEN } from './schemas.ts';
import type { PushTokenInput } from './schemas.ts';

/** Push tokens one user may hold (enforced atomically by the guard trigger). */
export const MAX_PUSH_TOKENS = 10;

/** The guard trigger's refusals as NettErrors; anything else unchanged. */
function claimError(error: unknown): unknown {
  const state = sqlState(error);
  if (state === '42501') {
    return new NettError('permission_denied', 'Notifications are not available in the demo workspace.');
  }
  if (state === '54000') {
    return new NettError(
      'conflict',
      `Notifications are on for ${MAX_PUSH_TOKENS} iPhones already. Turn them off on one you no longer use.`,
    );
  }
  return error;
}

/** Tokens are stored in lower-case hex, as APNs prints them. */
export function normalizePushToken(token: string): string | null {
  return PUSH_TOKEN.test(token) ? token.toLowerCase() : null;
}

async function assertOwnDevice(ctx: Ctx, deviceId: string): Promise<void> {
  const row = maybeOne(await ctx.tx<{ id: string }[]>`select id from nett.devices where id = ${deviceId}`);
  if (row === null) throw new NettError('not_found', 'device not found');
}

/**
 * Saves this phone's token for the caller (or refreshes it: environment, device, last seen).
 * Returns the row id, for the audit target.
 */
export async function registerPushToken(ctx: Ctx, input: PushTokenInput): Promise<{ id: string }> {
  const token = normalizePushToken(input.token);
  if (token === null) throw new NettError('invalid_input', 'token must be an APNs device token in hex');
  const deviceId = input.deviceId?.toLowerCase() ?? null;
  if (deviceId !== null) await assertOwnDevice(ctx, deviceId);
  try {
    return one(
      await ctx.tx<{ id: string }[]>`
        insert into nett.apns_tokens (owner_id, token, environment, device_id, created_at, last_seen_at)
        values (${ctx.userId}, ${token}, ${input.environment}, ${deviceId}, ${ctx.now}, ${ctx.now})
        on conflict (owner_id, token) do update
          set environment = excluded.environment,
              device_id = coalesce(excluded.device_id, nett.apns_tokens.device_id),
              last_seen_at = excluded.last_seen_at
        returning id`,
    );
  } catch (error) {
    throw claimError(error);
  }
}

/** Idempotent; only ever touches the caller's own row (RLS). */
export async function unregisterPushToken(ctx: Ctx, rawToken: string): Promise<void> {
  const token = normalizePushToken(rawToken);
  if (token === null) throw new NettError('invalid_input', 'token must be an APNs device token in hex');
  await ctx.tx`delete from nett.apns_tokens where token = ${token}`;
}
