/**
 * The nightly demo reset: regenerate demo-3-months to end yesterday in the demo owner's time zone,
 * clear its stored originals and reload it through the real use-cases. Server only.
 */
import 'server-only';
import { demoLastDay, resetDemoWorkspace } from '@nett/server/platform/demo.ts';
import { removeOwnerObjects } from '@nett/server/platform/demo-storage.ts';
import type { Sql } from '@nett/server';
import { anchoredDemoScenario } from '../../../../../../scripts/lib/demo/anchored.ts';

export async function resetDemo(
  sql: Sql,
  storage: { url: string; secretKey: string },
  owner: { userId: string; timeZone: string },
  now: Date,
): Promise<void> {
  const scenario = anchoredDemoScenario(demoLastDay(now, owner.timeZone));
  await removeOwnerObjects(storage, owner.userId);
  await resetDemoWorkspace(sql, owner.userId, scenario);
}
