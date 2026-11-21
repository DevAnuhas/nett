/**
 * Owner: platform builder. The ONLY module that uses the raw connection (postgres role).
 * Token resolution (before the owner is known) and job enumeration. Nothing here reads user data
 * beyond ids.
 */
import type { Sql } from './db.ts';
import type { TokenScope } from '@nett/core/types.ts';
import { notImplementedAsync } from './errors.ts';

export async function resolveDeviceToken(
  _sql: Sql,
  _token: string,
): Promise<{ userId: string; deviceId: string; deviceName: string; recentCount: number } | null> {
  return notImplementedAsync('resolveDeviceToken');
}
export async function resolveAgentToken(
  _sql: Sql,
  _token: string,
): Promise<{ userId: string; tokenId: string; tokenName: string; scope: TokenScope } | null> {
  return notImplementedAsync('resolveAgentToken');
}
export async function listOwnersForJobs(
  _sql: Sql,
): Promise<{ userId: string; timeZone: string; digestHour: number; cashCheckWeekday: number }[]> {
  return notImplementedAsync('listOwnersForJobs');
}
