import { asUser } from '../db/helpers.ts';
import type { TestUser } from '../db/helpers.ts';

/** A stored, stale series for deletion and wire tests. It never posts to the ledger. */
export async function seedRecurringDecision(user: TestUser): Promise<void> {
  const evidence = ['2026-02-15', '2026-05-15', '2026-08-15'].map((date) => ({
    id: crypto.randomUUID(),
    date,
  }));
  await asUser(user, async ({ tx }) => {
    await tx`
      insert into nett.recurring_charges (series_key, merchant_key, amount_minor, currency, cadence, evidence, status)
      values (${'c'.repeat(64)}, 'SAMPLE QUARTERLY HOSTING', 120000, 'LKR', 'quarterly',
        ${tx.json(evidence)}, 'confirmed')`;
  });
}
