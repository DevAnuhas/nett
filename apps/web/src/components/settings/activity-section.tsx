import type { AuditEntryView } from '@nett/server/contracts.ts';
import { SectionHeader } from '@/components/nett/section-header';
import { ActivityEntry } from './activity-entry';

/**
 * Everything that touched your ledger. The section is the "Activity log" region (named by its
 * heading): what, who, and whether it was allowed, in plain words (activityRow). The raw action is
 * never shown; each row carries it as data-action for tools and tests.
 */
export function ActivitySection({
  entries,
  today,
  timeZone,
}: {
  entries: readonly AuditEntryView[];
  today: string;
  timeZone: string;
}) {
  return (
    <section id="activity" aria-labelledby="activity-title" className="flex scroll-mt-6 flex-col gap-3">
      <SectionHeader id="activity-title" title="Activity log" />
      <div className="rounded-lg border bg-card">
        {entries.length === 0 ? (
          <p className="p-4 text-muted-foreground">Nothing yet.</p>
        ) : (
          <ul className="flex flex-col divide-y">
            {entries.map((e) => (
              <ActivityEntry key={e.id} entry={e} today={today} timeZone={timeZone} />
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
