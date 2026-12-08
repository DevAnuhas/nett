/**
 * The web's write path in DB tests: what `mutate()` in apps/web does for a Server Action, so a test
 * covers the call the page makes, its audit row included. A signed-in owner (actor `web`), through
 * `audited` with the action `web.<name>`, RLS applying.
 */
import { audited } from '../../src/db.ts';
import type { Actor, Ctx } from '../../src/db.ts';
import { testSql } from './helpers.ts';
import type { TestUser } from './helpers.ts';

export interface WebCall<T> {
  /** The action without the prefix, as the Server Action names it: 'set_plan' -> 'web.set_plan'. */
  action: string;
  detail?: Record<string, unknown>;
  target?: (result: T) => { type: string; id: string } | undefined;
  now?: Date;
  actor?: Partial<Actor>;
}

export async function asWeb<T>(user: TestUser, call: WebCall<T>, fn: (ctx: Ctx) => Promise<T>): Promise<T> {
  const actor: Actor = { type: 'web', userId: user.userId, id: 'web-session', ...call.actor };
  return audited(
    testSql(),
    actor,
    { action: `web.${call.action}`, detail: call.detail, target: call.target, now: call.now },
    fn,
  );
}

export interface AuditRow {
  outcome: string;
  targetType: string | null;
  targetId: string | null;
  detail: Record<string, unknown>;
}

/** The owner's audit rows for one web action, oldest first. */
export async function webAudit(user: TestUser, action: string): Promise<AuditRow[]> {
  const rows = await testSql()<
    {
      outcome: string;
      target_type: string | null;
      target_id: string | null;
      detail: Record<string, unknown>;
    }[]
  >`
    select outcome, target_type, target_id, detail from nett.audit_log
    where owner_id = ${user.userId} and action = ${`web.${action}`}
    order by id`;
  return rows.map((r) => ({
    outcome: r.outcome,
    targetType: r.target_type,
    targetId: r.target_id,
    detail: r.detail,
  }));
}
