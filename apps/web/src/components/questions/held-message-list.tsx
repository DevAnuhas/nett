import type { HeldBankMessage } from '@nett/server/contracts.ts';
import { MoneyProse } from '@/components/nett/money-prose';
import { heldMessageSummary } from '@/lib/questions/held-messages';

/**
 * The bank messages Nett kept aside, newest first: what moved and when, then what happened and
 * what to do. Amounts stay whole on one line, and long words break rather than run out of the card.
 */
export function HeldMessageList({ held, today }: { held: readonly HeldBankMessage[]; today: string }) {
  return (
    <ul className="flex flex-col gap-3">
      {held.map((message) => (
        <li key={message.originalId} className="flex flex-col gap-1 rounded-lg border bg-card p-4">
          <h3 className="font-medium break-words">
            <MoneyProse text={heldMessageSummary(message, today)} />
          </h3>
          <p className="text-sm break-words text-muted-foreground">
            <MoneyProse text={message.message} />
          </p>
        </li>
      ))}
    </ul>
  );
}
