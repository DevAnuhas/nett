import type { StartOverLineText } from '@nett/server/workspace.ts';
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

/** The last sections of Settings: Start over, then Sign out. */
export function ClosingSections({ email, demo, today, startOver }: ClosingSectionsProps) {
  return (
    <>
      <StartOverSection demo={demo} today={today} deletes={startOver} />
      <SignOutSection email={email} />
    </>
  );
}
