/**
 * APNs device tokens of the iPhone app (docs/ios/ARCHITECTURE.md §8), stored in nett.apns_tokens
 * (migration 20261204210000). The demo workspace is refused here, before any write, as the web's
 * claim_push_subscription refuses it. The table's guard trigger refuses an 11th token; its
 * take-over trigger moves the token only when the registration's sign-in is still live and
 * its binding is current. Nothing is sent from here:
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

function requireSignIn(ctx: Ctx): string {
  const sessionId = ctx.actor.type === 'web' ? ctx.actor.id : undefined;
  if (sessionId === undefined) throw new NettError('permission_denied', 'A live sign-in is required.');
  return sessionId;
}

/** The demo workspace never stores push tokens. SQL checks again in the registration. */
async function assertNotDemo(ctx: Ctx): Promise<void> {
  const row = maybeOne(
    await ctx.tx<{ is_demo: boolean }[]>`
      select is_demo from nett.profiles where owner_id = ${ctx.userId}`,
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
  const sessionId = requireSignIn(ctx);
  await assertNotDemo(ctx);
  const deviceId = input.deviceId?.toLowerCase() ?? null;
  if (deviceId !== null) await assertOwnDevice(ctx, deviceId);
  try {
    return one(
      await ctx.tx<{ id: string }[]>`
        insert into nett.apns_tokens (owner_id, token, environment, device_id, created_at, last_seen_at, sign_in_session_id)
        values (${ctx.userId}, ${token}, ${input.environment}, ${deviceId}, ${ctx.now}, ${ctx.now}, ${sessionId})
        on conflict (owner_id, token) do update
          set environment = excluded.environment,
              device_id = coalesce(excluded.device_id, nett.apns_tokens.device_id),
              last_seen_at = excluded.last_seen_at,
              sign_in_session_id = excluded.sign_in_session_id
        returning id`,
    );
  } catch (error) {
    throw claimError(error);
  }
}

/** Idempotent, scoped to the calling sign-in or an earlier registration by the same owner. */
export async function unregisterPushToken(ctx: Ctx, rawToken: string, priorOnly: boolean): Promise<void> {
  const token = normalizePushToken(rawToken);
  if (token === null) throw new NettError('invalid_input', 'token must be an APNs device token in hex');
  await ctx.tx`select nett.unregister_apns_token(${token}, ${requireSignIn(ctx)}, ${priorOnly})`;
}
