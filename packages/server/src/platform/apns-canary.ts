import { audit, one, withUser } from '../db.ts';
import type { Actor, Sql } from '../db.ts';
import type { ApnsCanaryReceipt } from './dispatch.ts';

export interface ApnsCanaryBinding {
  ownerId: string;
  bindingId: string;
  sessionId: string;
}

type Delivery = 'accepted' | 'rejected' | 'uncertain';

/** Durably consume the opt-in and then fence this one bounded send against sign-out and takeover. */
export async function dispatchApnsCanary(
  sql: Sql,
  binding: ApnsCanaryBinding,
  send: (token: string) => Promise<Delivery>,
): Promise<ApnsCanaryReceipt> {
  const actor: Actor = { type: 'system', userId: binding.ownerId, id: 'apns-canary' };
  const claimed = await withUser(
    sql,
    actor,
    async ({ tx }) =>
      one(
        await tx<{ claimed: boolean }[]>`
      select nett.claim_apns_canary(${binding.bindingId}, ${binding.sessionId}) as claimed
    `,
      ).claimed,
  );
  if (!claimed) return { status: 'unavailable', auditRecorded: null };

  const receipt: ApnsCanaryReceipt = { status: 'unavailable', auditRecorded: false };
  // This single manual canary holds the binding and sign-in until the transport's bounded
  // response. The durable claim survives transaction failure. Keep any known provider result.
  await withUser(sql, actor, async ({ tx }) => {
    const { token } = one(
      await tx<{ token: string | null }[]>`
      select nett.lock_apns_canary_target(${binding.bindingId}, ${binding.sessionId}) as token
    `,
    );
    if (token !== null) receipt.status = await send(token).catch(() => 'uncertain' as const);
  }).catch(() => null);
  try {
    await audit(sql, actor, {
      action: 'system.apns_canary_result',
      outcome: receipt.status === 'accepted' ? 'ok' : 'error',
      targetType: 'apns_token',
      targetId: binding.bindingId,
      detail: { result: receipt.status },
    });
    receipt.auditRecorded = true;
  } catch {
    // The caller still needs the provider result. The claim stays consumed.
  }
  return receipt;
}
