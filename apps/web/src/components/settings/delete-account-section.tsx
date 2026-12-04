import { accountDeletion } from '@nett/server';
import { ChevronLink } from '@/components/nett/chevron-link';
import { SectionHeader } from '@/components/nett/section-header';
import { DeleteAccountButton } from './delete-account-button';

/**
 * Delete account: what goes (every list Start over has, deleted and kept alike, from
 * accountDeletion.accountDeletionList), then Delete account through the ConfirmSheet. Placement and
 * every word are draft for the owner (D-107).
 */
export function DeleteAccountSection({ demo }: { demo: boolean }) {
  return (
    <section
      id="delete-account"
      aria-labelledby="delete-account-title"
      className="flex scroll-mt-6 flex-col gap-3"
    >
      <SectionHeader id="delete-account-title" title="Delete account" />
      <div className="flex flex-col gap-4 rounded-lg border border-destructive/35 bg-card p-4">
        <div className="flex flex-col gap-1">
          <p className="text-sm font-medium">Deletes everything Nett holds for you, for good</p>
          <ul className="list-disc pl-5 text-sm text-muted-foreground">
            {accountDeletion.accountDeletionList().map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
        <p className="text-sm text-muted-foreground">
          Your phones stop forwarding SMS, agents and connected apps lose access, and you are signed out on
          every device. To keep your account and only clear your ledger, use Start over instead.
        </p>
        <ChevronLink href="/privacy#deletion" className="self-start">
          What deleting your account means
        </ChevronLink>
        {demo ? <p className="text-sm text-muted-foreground">Not available in the demo.</p> : null}
        <DeleteAccountButton disabled={demo} />
      </div>
    </section>
  );
}
