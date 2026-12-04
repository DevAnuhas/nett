import { LegalLinks } from '@/components/legal/legal-links';
import { DeleteAccountSection } from './delete-account-section';
import { SignOutSection } from './sign-out-section';
import { StartOverSection } from './start-over-section';

/** The last sections of Settings: Start over, Delete account, Sign out, then help and the legal pages. */
export function ClosingSections({ email, demo }: { email: string | null; demo: boolean }) {
  return (
    <>
      <StartOverSection demo={demo} />
      <DeleteAccountSection demo={demo} />
      <SignOutSection email={email} />
      <LegalLinks />
    </>
  );
}
