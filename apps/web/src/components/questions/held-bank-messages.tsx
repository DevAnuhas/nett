import { SectionHeader } from '@/components/nett/section-header';
import { loadGroupedQueue } from '@/lib/data/questions';
import { getViewer } from '@/lib/data/viewer';
import { heldMessageSummary } from '@/lib/questions/held-messages';

/** Bank messages Nett kept without adding a payment, because the bank feed may already have it. */
export async function HeldBankMessages() {
  const [result, viewer] = await Promise.all([loadGroupedQueue(), getViewer()]);
  const held = result.ok ? (result.data.heldMessages ?? []) : [];
  if (held.length === 0) return null;
  return (
    <section aria-labelledby="held-bank-messages">
      <SectionHeader id="held-bank-messages" title="Bank messages kept aside" />
      <ul className="flex flex-col gap-3">
        {held.map((message) => (
          <li key={message.originalId} className="flex flex-col gap-1 rounded-lg border bg-card p-4">
            <h3 className="font-medium">{heldMessageSummary(message, viewer.today)}</h3>
            <p className="text-sm text-muted-foreground">{message.message}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
