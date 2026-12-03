import type { AuditEntryView } from '@nett/server/contracts.ts';
import { formatShortDate, formatTime } from '@/lib/format/dates';
import { activityRow } from '@/lib/settings/activity-row';
import { cn } from '@/lib/utils';

/** One entry: what and who on the left, when and the outcome on the right. */
export function ActivityEntry({
  entry: e,
  today,
  timeZone,
}: {
  entry: AuditEntryView;
  today: string;
  timeZone: string;
}) {
  const row = activityRow(e);
  return (
    <li data-action={e.action} className="flex items-baseline justify-between gap-3 px-4 py-3">
      <span className="flex min-w-0 flex-col">
        <span className="font-medium text-pretty">{row.what}</span>
        <span className="text-sm text-subtle">{row.who}</span>
      </span>
      <span className="flex shrink-0 flex-col items-end">
        <span className="nett-amount text-sm text-muted-foreground">
          {formatShortDate(e.at.slice(0, 10), today)}, {formatTime(e.at, timeZone)}
        </span>
        <span className={cn('text-sm', e.outcome === 'ok' ? 'text-subtle' : 'font-medium text-attention')}>
          {row.outcome}
        </span>
      </span>
    </li>
  );
}
