import { trackFromDefault } from '@nett/server/workspace.ts';
import type { StartOverLineText } from '@nett/server/workspace.ts';
import { SectionHeader } from '@/components/nett/section-header';
import { StartOverButton } from './start-over-button';
import { StartOverLists } from './start-over-lists';

interface StartOverSectionProps {
  demo: boolean;
  /** Today in the owner's zone. */
  today: string;
  /** What each line it deletes holds today; null when that could not be read. */
  deletes: readonly StartOverLineText[] | null;
}

/**
 * Danger zone: what Start over deletes, with what each line holds today, and what it keeps (the
 * reset's own lists); the first day Nett counts afterwards; then Start over through the
 * ConfirmSheet. Placement and copy proposed: owner to confirm.
 */
export function StartOverSection({ demo, today, deletes }: StartOverSectionProps) {
  return (
    <section id="start-over" aria-labelledby="start-over-title" className="flex scroll-mt-6 flex-col gap-3">
      <SectionHeader id="start-over-title" title="Start over" />
      <div className="flex flex-col gap-4 rounded-lg border border-destructive/35 bg-card p-4">
        <StartOverLists deletes={deletes} />
        {demo ? <p className="text-sm text-muted-foreground">Not available in the demo.</p> : null}
        <StartOverButton disabled={demo} today={today} defaultDay={trackFromDefault(today)} />
      </div>
    </section>
  );
}
