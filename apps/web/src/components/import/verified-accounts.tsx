import type { ImportStatusView } from '@nett/server/contracts.ts';
import { Chip } from '@/components/nett/chip';
import { List } from '@/components/nett/list';
import { ListRow } from '@/components/nett/list-row';
import { ListRowText } from '@/components/nett/list-row-text';
import { SectionHeader } from '@/components/nett/section-header';
import { verificationChips } from '@/lib/format/verification';

interface VerifiedAccountsProps {
  accounts: ImportStatusView['accounts'];
  today: string;
}

/** How far each statement account is verified, so the next file to import is obvious. */
export function VerifiedAccounts({ accounts, today }: VerifiedAccountsProps) {
  return (
    <section aria-labelledby="verified-accounts">
      <SectionHeader id="verified-accounts" title="Verified so far" />
      <List aria-labelledby="verified-accounts">
        {accounts.map((a) => (
          <ListRow key={a.id} href={`/timeline?account=${a.id}`}>
            <ListRowText title={a.name}>
              {verificationChips(
                {
                  verifiedAsOf: a.verifiedAsOf,
                  verifiedBalance: null,
                  pendingCount: a.pendingCount,
                  estimatedSince: a.estimatedSince,
                  // This list shows chips only; a place with a checkpoint is anchored.
                  balanceKnown: a.verifiedAsOf !== null,
                },
                today,
              ).map((chip) => (
                <Chip key={chip.label} kind={chip.kind}>
                  {chip.label}
                </Chip>
              ))}
            </ListRowText>
          </ListRow>
        ))}
      </List>
    </section>
  );
}
