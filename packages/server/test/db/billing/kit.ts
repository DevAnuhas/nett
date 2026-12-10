/** Shared helpers for the billing DB tests. No module-level mutable state; synthetic data only. */
import type { StoreEntitlement } from '@nett/core/billing.ts';
import type { Sql, TxSql } from '../../../src/db.ts';
import { testSql } from '../helpers.ts';

export const HOUR = 3_600_000;
export const MINUTE = 60_000;

/** A live monthly App Store entitlement, a day from expiry, unless overridden. */
export function entitlement(over: Partial<StoreEntitlement> = {}): StoreEntitlement {
  return {
    active: true,
    periodType: 'normal',
    store: 'app_store',
    environment: 'production',
    productId: 'nett.monthly.sample',
    expiresAt: new Date(Date.now() + 24 * HOUR),
    willRenew: true,
    billingIssue: false,
    ...over,
  };
}

/** A webhook event id no other test uses. */
export function eventId(): string {
  return `evt-${crypto.randomUUID()}`;
}

const ROLLBACK = 'rollback-on-purpose';

/**
 * Runs `fn` in a transaction and rolls it back: what it returned, and nothing kept. For statements
 * that touch every file's rows (a prune) or read global counts (the admin snapshot). `sql` defaults
 * to the postgres pool; `isolation` to read committed.
 */
export async function inRollback<T>(
  fn: (tx: TxSql) => Promise<T>,
  opts: { sql?: Sql; isolation?: 'read committed' | 'repeatable read' } = {},
): Promise<T> {
  const sql = opts.sql ?? testSql();
  const holder: { result?: { value: T } } = {};
  try {
    await sql.begin(`isolation level ${opts.isolation ?? 'read committed'}`, async (tx) => {
      holder.result = { value: await fn(tx) };
      throw new Error(ROLLBACK);
    });
  } catch (error) {
    if (!(error instanceof Error) || error.message !== ROLLBACK) throw error;
  }
  if (holder.result === undefined) throw new Error('inRollback: the transaction ended without a result');
  return holder.result.value;
}
