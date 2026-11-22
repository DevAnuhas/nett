import type { AuditEntryView } from '@nett/server/contracts.ts';
import { SectionHeader } from '@/components/nett/section-header';
import { formatShortDate, formatTime } from '@/lib/format/dates';
import { activityLabel } from '@/lib/settings/activity-labels';
import { cn } from '@/lib/utils';

const ACTOR: Record<AuditEntryView['actorType'], string> = {
  web: 'You, on the web',
  device: 'Device',
  agent_token: 'Agent token',
  oauth: 'Connected app',
  system: 'nett',
};

const OUTCOME: Record<AuditEntryView['outcome'], string> = { ok: 'Done', denied: 'Refused', error: 'Failed' };

/** Everything that touched your ledger. The section is the "Activity log" region (named by its heading): who, what, and whether it was allowed. */
export function ActivitySection({
  entries,
  today,
  timeZone,
}: {
  entries: AuditEntryView[];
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
              <li key={e.id} className="flex items-baseline justify-between gap-3 px-4 py-3">
                <span className="flex min-w-0 flex-col">
                  <span className="font-medium text-pretty">{activityLabel(e.action) ?? e.action}</span>
                  <span className="text-sm text-subtle">
                    {ACTOR[e.actorType]}
                    {e.actorLabel === null ? '' : `: ${e.actorLabel}`}
                  </span>
                  {/* The raw action stays: precise, searchable, and what agents and support see. */}
                  {activityLabel(e.action) === null ? null : (
                    <span className="truncate text-xs text-subtle">{e.action}</span>
                  )}
                </span>
                <span className="flex shrink-0 flex-col items-end">
                  <span className="nett-amount text-sm text-muted-foreground">
                    {formatShortDate(e.at.slice(0, 10), today)}, {formatTime(e.at, timeZone)}
                  </span>
                  <span
                    className={cn(
                      'text-sm',
                      e.outcome === 'ok' ? 'text-subtle' : 'font-medium text-attention',
                    )}
                  >
                    {OUTCOME[e.outcome]}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
