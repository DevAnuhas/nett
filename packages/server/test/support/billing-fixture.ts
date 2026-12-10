/**
 * An entitlement row for an owner, written the way the server writes it (the system path,
 * docs/billing.md §3), for suites that need a row in every owner table. Synthetic values only.
 */
import { writeEntitlement } from '../../src/system.ts';
import { testSql } from '../db/helpers.ts';

export async function seedEntitlement(ownerId: string): Promise<void> {
  await writeEntitlement(
    testSql(),
    ownerId,
    {
      active: true,
      periodType: 'trial',
      store: 'app_store',
      environment: 'sandbox',
      productId: 'nett.monthly.fixture',
      expiresAt: new Date(Date.now() + 86_400_000),
      willRenew: true,
      billingIssue: false,
    },
    new Date(),
  );
}
