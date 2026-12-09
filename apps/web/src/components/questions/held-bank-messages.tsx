import type { HeldBankMessage } from '@nett/server/contracts.ts';
import { SectionHeader } from '@/components/nett/section-header';
import { loadGroupedQueue } from '@/lib/data/questions';
import { getViewer } from '@/lib/data/viewer';
import { HeldMessageList } from './held-message-list';

const NONE: readonly HeldBankMessage[] = [];

/** Bank messages Nett kept without adding a payment, because the bank feed may already have it. */
export async function HeldBankMessages() {
  const [result, viewer] = await Promise.all([loadGroupedQueue(), getViewer()]);
  const held = result.ok ? (result.data.heldMessages ?? NONE) : NONE;
  if (held.length === 0) return null;
  return (
    <section aria-labelledby="held-bank-messages">
      <SectionHeader id="held-bank-messages" title="Bank messages kept aside" />
      <HeldMessageList held={held} today={viewer.today} />
    </section>
  );
}
