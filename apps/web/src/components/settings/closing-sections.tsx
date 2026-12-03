import { SignOutSection } from './sign-out-section';
import { StartOverSection } from './start-over-section';

/** The last sections of Settings: Start over, then Sign out. */
export function ClosingSections({ email, demo }: { email: string | null; demo: boolean }) {
  return (
    <>
      <StartOverSection demo={demo} />
      <SignOutSection email={email} />
    </>
  );
}
