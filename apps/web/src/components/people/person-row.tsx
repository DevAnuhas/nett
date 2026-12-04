import type { PersonBalance } from '@nett/server/contracts.ts';
import { Amount } from '@/components/nett/amount';
import { ChevronLink } from '@/components/nett/chevron-link';
import type { MoneyPlaceOption } from '@/lib/data/types';
import { formatShortDate } from '@/lib/format/dates';
import { personStanding } from '@/lib/format/person';
import { SettleUpSheet } from './settle-up-sheet';

interface PersonRowProps {
  person: PersonBalance;
  accounts: MoneyPlaceOption[];
  today: string;
  /** The owner's time zone, for the settlement's day. */
  timeZone: string;
}

export function PersonRow({ person, accounts, today, timeZone }: PersonRowProps) {
  const balance = person.balances[0] ?? null;
  const standing = personStanding(person.name, balance);
  return (
    <li className="flex flex-col gap-3 p-4">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-medium">{person.name}</h2>
        {/* Ledger convention (P11): + in the positive tint when they owe you, − in ink when you owe. */}
        {standing.settles === null || balance === null ? null : (
          <Amount value={balance} sign="always" size="lg" />
        )}
      </div>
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
            timeZone={timeZone}
          />
        )}
        <ChevronLink href={`/timeline?person=${person.personId}`}>History</ChevronLink>
      </div>
    </li>
  );
}
