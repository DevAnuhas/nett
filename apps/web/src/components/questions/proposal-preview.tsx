import type { ProposalDraft, ProposalPerson } from '@nett/server/contracts-ai.ts';
import { Amount } from '@/components/nett/amount';
import { formatShortDate, isIsoDate } from '@/lib/format/dates';

const shareLabel = {
  owes: 'owes you',
  gift: 'gift',
  already_paid: 'already paid',
} as const;

function personKey(person: ProposalPerson): string {
  return person.kind === 'new' ? person.key : person.personId;
}

function draftKey(draft: ProposalDraft): string | null {
  switch (draft.kind) {
    case 'new_person': {
      return `new:${draft.key}`;
    }
    case 'payment':
    case 'repayment': {
      return `${draft.kind}:${draft.transactionId}`;
    }
    case 'cash': {
      return `cash:${draft.accountId}:${draft.date}:${personKey(draft.person)}:${draft.direction}:${draft.amount.minor}`;
    }
    case 'person_balance': {
      return `balance:${personKey(draft.person)}`;
    }
    default: {
      return null;
    }
  }
}

/** "26 Nov", as every other date in Nett; a date it cannot read is shown as it came. */
function dayOf(iso: string, today: string): string {
  return isIsoDate(iso) ? formatShortDate(iso, today) : iso;
}

function renderDraft(draft: ProposalDraft, today: string) {
  switch (draft.kind) {
    case 'new_person': {
      return <span>Add {draft.name} to your people</span>;
    }
    case 'payment': {
      return (
        <>
          <span>
            {draft.description} · <Amount value={draft.total} size="sm" className="font-normal" />
          </span>
          <ul className="pl-3 text-muted-foreground">
            {draft.myShare === null ? null : (
              <li>
                Your share in {draft.myShare.categoryName} ·{' '}
                <Amount value={draft.myShare.amount} size="sm" className="font-normal" />
              </li>
            )}
            {draft.shares.map((share) => (
              <li key={personKey(share.person)}>
                {share.person.name} · <Amount value={share.amount} size="sm" className="font-normal" /> ·{' '}
                {shareLabel[share.relation]}
              </li>
            ))}
          </ul>
        </>
      );
    }
    case 'repayment': {
      return (
        <span>
          Link {draft.description} ({dayOf(draft.date, today)}) as {draft.person.name}’s repayment ·{' '}
          <Amount value={draft.amount} size="sm" className="font-normal" />
        </span>
      );
    }
    case 'cash': {
      return (
        <span>
          {draft.direction === 'they_paid_me'
            ? `${draft.person.name} paid you`
            : `You paid ${draft.person.name}`}
          {' · '}
          <Amount value={draft.amount} size="sm" className="font-normal" /> · {draft.accountName} ·{' '}
          {dayOf(draft.date, today)}
        </span>
      );
    }
    case 'person_balance': {
      return (
        <span>
          Change to what {draft.person.name} owes you ·{' '}
          <Amount value={draft.change} size="sm" className="font-normal" />
        </span>
      );
    }
    default: {
      return null;
    }
  }
}

export function canConfirmPreview(drafts: readonly ProposalDraft[]): boolean {
  return drafts.length > 0 && drafts.every((draft) => draftKey(draft) !== null);
}

export function ProposalPreview({ drafts, today }: { drafts: readonly ProposalDraft[]; today: string }) {
  if (!canConfirmPreview(drafts)) return null;
  return (
    <ul
      aria-label="Proposal preview"
      className="flex flex-col gap-2 rounded-lg border bg-muted/40 p-3 text-sm"
    >
      {drafts.map((draft) => (
        <li key={draftKey(draft)}>{renderDraft(draft, today)}</li>
      ))}
    </ul>
  );
}
