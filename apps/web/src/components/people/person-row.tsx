import type { PersonBalance } from '@nett/server/contracts.ts';
import { Amount } from '@/components/nett/amount';
import { ChevronLink } from '@/components/nett/chevron-link';
import { NameAmountRow } from '@/components/nett/name-amount-row';
import type { MoneyPlaceOption } from '@/lib/data/types';
import { formatShortDate } from '@/lib/format/dates';
import { personStanding } from '@/lib/format/person';
import { SettleUpSheet } from './settle-up-sheet';

interface PersonRowProps {
  person: PersonBalance;
  accounts: MoneyPlaceOption[];
  /** Today in the owner's time zone, by the server's clock when the page loaded. */
  today: string;
}

export function PersonRow({ person, accounts, today }: PersonRowProps) {
  const balance = person.balances[0] ?? null;
  const standing = personStanding(person.name, balance);
  return (
    <li className="flex flex-col gap-3 p-4">
      <NameAmountRow>
        <h2 className="font-medium">{person.name}</h2>
        {/* Ledger convention (P11): + in the positive tint when they owe you, − in ink when you owe. */}
        {standing.settles === null || balance === null ? null : (
          <Amount value={balance} sign="always" size="lg" />
        )}
      </NameAmountRow>
      <p className="-mt-2 text-sm text-muted-foreground">
        {standing.text}
        {person.lastActivity === null ? '' : `. Last activity ${formatShortDate(person.lastActivity, today)}`}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {/* Nothing to settle when all square (S15). */}
        {standing.settles === null ? null : (
          <SettleUpSheet
            personId={person.personId}
            name={person.name}
            standing={standing}
            accounts={accounts}
            today={today}
          />
        )}
        <ChevronLink href={`/timeline?person=${person.personId}`}>History</ChevronLink>
      </div>
    </li>
  );
}
