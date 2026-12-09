/**
 * A RevenueCat double for tests (docs/billing.md §8: no test ever uses the real key). Build one per
 * test: it answers from what the test set, records every call, and refuses ids the real adapter
 * refuses, so a test cannot pass with an id production would never send.
 */
import { isAppUserId } from '@nett/core/billing.ts';
import type { StoreEntitlement } from '@nett/core/billing.ts';
import { RevenueCatError } from '../../src/billing/revenuecat.ts';
import type { RevenueCatPort } from '../../src/billing/revenuecat.ts';

type ReadAnswer = StoreEntitlement | null | RevenueCatError;
type DeleteAnswer = 'deleted' | 'absent' | RevenueCatError;

export interface FakeRevenueCat extends RevenueCatPort {
  /** Every id read, in order. */
  readonly reads: string[];
  /** Every id asked to be deleted, in order. */
  readonly deletes: string[];
  /** What a read of `id` answers from now on (default: null, no entitlement). */
  answer: (id: string, answer: ReadAnswer) => void;
  /** What a delete of `id` answers from now on (default: 'deleted'). */
  answerDelete: (id: string, answer: DeleteAnswer) => void;
}

/** A live paid entitlement a day from expiry, unless overridden. */
export function liveEntitlement(over: Partial<StoreEntitlement> = {}): StoreEntitlement {
  return {
    active: true,
    periodType: 'normal',
    store: 'app_store',
    environment: 'production',
    productId: 'nett.monthly.sample',
    expiresAt: new Date(Date.now() + 86_400_000),
    willRenew: true,
    billingIssue: false,
    ...over,
  };
}

function checked(id: string): string {
  if (!isAppUserId(id)) throw new RangeError('RevenueCat: the app user id must be a lowercase UUID');
  return id;
}

export function fakeRevenueCat(): FakeRevenueCat {
  const reads: string[] = [];
  const deletes: string[] = [];
  const readAnswers = new Map<string, ReadAnswer>();
  const deleteAnswers = new Map<string, DeleteAnswer>();
  return {
    reads,
    deletes,
    answer(id, answer) {
      readAnswers.set(id, answer);
    },
    answerDelete(id, answer) {
      deleteAnswers.set(id, answer);
    },
    async getCustomerAccess(appUserId) {
      reads.push(checked(appUserId));
      const answer = readAnswers.get(appUserId) ?? null;
      if (answer instanceof RevenueCatError) throw answer;
      return answer;
    },
    async deleteCustomer(appUserId) {
      deletes.push(checked(appUserId));
      const answer = deleteAnswers.get(appUserId) ?? 'deleted';
      if (answer instanceof RevenueCatError) throw answer;
      return answer;
    },
  };
}
