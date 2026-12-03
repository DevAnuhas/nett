import type { TransactionListItem } from '@nett/server/contracts.ts';
import { Amount } from '@/components/nett/amount';
import { Chip } from '@/components/nett/chip';
import { ListRow } from '@/components/nett/list-row';
import { ListRowText } from '@/components/nett/list-row-text';
import { rowSubtitle } from '@/lib/timeline/subtitle';

interface TransactionRowProps {
  item: TransactionListItem;
  /** What the row is called: rowTitle, so a bare bank reference reads as plain words. */
  title: string;
  /** The place for the subtitle (placePart): null on that place's own timeline. */
  place: string | null;
  href: string;
}

/** One movement: who, where it was filed, and the signed amount in ink or pencil. */
export function TransactionRow({ item, title, place, href }: TransactionRowProps) {
  return (
    <ListRow href={href} scroll={false} density="compact">
      <ListRowText title={title} detail={rowSubtitle(title, [item.counterpartLabel, place])}>
        {item.hasOpenQuestion ? <Chip kind="attention">Question open</Chip> : null}
        {item.state === 'void' ? <Chip>Void</Chip> : null}
      </ListRowText>
      <span className="flex flex-col items-end gap-0.5 self-start pt-0.5">
        <Amount
          value={item.amount}
          sign="always"
          estimated={item.state === 'estimated' || item.state === 'needs_review'}
          voided={item.state === 'void'}
        />
        {item.original === null ? null : <Amount value={item.original} size="sm" className="text-subtle" />}
      </span>
    </ListRow>
  );
}
