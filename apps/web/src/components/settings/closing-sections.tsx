import type { StartOverLineText } from '@nett/server/workspace.ts';
import { LegalLinks } from '@/components/legal/legal-links';
import { DeleteAccountSection } from './delete-account-section';
import { SignOutSection } from './sign-out-section';
import { StartOverSection } from './start-over-section';

interface ClosingSectionsProps {
  email: string | null;
  demo: boolean;
  /** Today in the owner's zone. */
  today: string;
  /** Start over's Deletes lines with their counts; null when they could not be read. */
  startOver: readonly StartOverLineText[] | null;
}

/** The last sections of Settings: Start over, Delete account, Sign out, then help and the legal pages. */
export function ClosingSections({ email, demo, today, startOver }: ClosingSectionsProps) {
  return (
    <>
      <StartOverSection demo={demo} today={today} deletes={startOver} />
      <DeleteAccountSection demo={demo} />
      <SignOutSection email={email} />
      <LegalLinks />
    </>
  );
}
