/**
 * The nightly demo reset. First the account itself is put back (email, an unknown password, no
 * ban, no MFA factors or passkeys: whatever a visitor changed), then demo-3-months is regenerated
 * to end yesterday in the story's time zone (not the profile's, which a visitor may have changed;
 * the wipe resets it), its stored originals are cleared and it is reloaded through the real
 * use-cases. Server only.
 */
import 'server-only';
import type { AuthAdmin } from '@nett/server/platform/auth-admin.ts';
import { demoLastDay, resetDemoWorkspace } from '@nett/server/platform/demo.ts';
import { removeOwnerObjects } from '@nett/server/platform/demo-storage.ts';
import type { Sql } from '@nett/server';
import { DEMO_TIME_ZONE, anchoredDemoScenario } from '../../../../../../scripts/lib/demo/anchored.ts';

export interface DemoResetDeps {
  sql: Sql;
  storage: { url: string; secretKey: string };
  admin: Pick<AuthAdmin, 'resetUser'>;
  /** DEMO_USER_EMAIL, re-asserted on the account; null leaves the email alone. */
  email: string | null;
}

export async function resetDemo(deps: DemoResetDeps, owner: { userId: string }, now: Date): Promise<void> {
  await deps.admin.resetUser(owner.userId, deps.email);
  const scenario = anchoredDemoScenario(demoLastDay(now, DEMO_TIME_ZONE));
  await removeOwnerObjects(deps.storage, owner.userId);
  await resetDemoWorkspace(deps.sql, owner.userId, scenario);
}
