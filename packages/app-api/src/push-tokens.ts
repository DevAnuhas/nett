/**
 * APNs device tokens of the iPhone app (docs/ios/ARCHITECTURE.md §8), stored in nett.apns_tokens
 * (migration 20261204210000). The demo workspace is refused here, before any write, as the web's
 * claim_push_subscription refuses it. The table's guard trigger refuses an 11th token; its
 * take-over trigger removes the same token from any other owner. Nothing is sent from here:
 * apns.ts sends, behind NETT_APNS=on, once the dispatcher is wired (docs/ios/PUSH.md).
 */
import { maybeOne, one } from '@nett/server/db.ts';
import type { Ctx } from '@nett/server/db.ts';
import { NettError } from '@nett/server/errors.ts';
import { sqlState } from './errors.ts';
import { PUSH_TOKEN } from './schemas.ts';
import type { PushTokenInput } from './schemas.ts';

/** Push tokens one user may hold (enforced atomically by the guard trigger). */
export const MAX_PUSH_TOKENS = 10;

const DEMO_REFUSAL = 'Notifications are not available in the demo workspace.';

/** The guard trigger's refusal as a NettError; anything else unchanged. */
function claimError(error: unknown): unknown {
  if (sqlState(error) === '54000') {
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

/** The demo workspace never stores push tokens. Locks the profile row for the count check. */
async function assertNotDemo(ctx: Ctx): Promise<void> {
  const row = maybeOne(
    await ctx.tx<{ is_demo: boolean }[]>`
      select is_demo from nett.profiles where owner_id = ${ctx.userId} for update`,
  );
  if (row === null || row.is_demo) throw new NettError('permission_denied', DEMO_REFUSAL);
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
  await assertNotDemo(ctx);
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
