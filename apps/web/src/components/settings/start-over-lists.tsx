import { startOverList } from '@nett/server/workspace.ts';
import type { StartOverLineText } from '@nett/server/workspace.ts';

/** One titled list, its items labelled by the title; a count, when there is one, under its line. */
function list(id: string, title: string, lines: readonly StartOverLineText[]) {
  return (
    <div className="flex flex-col gap-1">
      <p id={id} className="text-sm font-medium">
        {title}
      </p>
      <ul aria-labelledby={id} className="list-disc pl-5 text-sm text-muted-foreground">
        {lines.map((line) => (
          <li key={line.label}>
            {line.label}
            {line.summary === null ? null : (
              <span className="block text-xs text-foreground tabular-nums">{line.summary}</span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The lines without counts: what it keeps (labels only), and what it deletes when counts are missing. */
const KEPT: readonly StartOverLineText[] = startOverList('kept').map((label) => ({ label, summary: null }));
const UNCOUNTED: readonly StartOverLineText[] = startOverList('wiped').map((label) => ({
  label,
  summary: null,
}));

/**
 * What Start over deletes and keeps (the reset's own lists, workspace.startOverList). Under each
 * line it deletes, what that line holds today ("1,204 transactions", workspace.startOverCountText);
 * the lines it keeps are labels only. Without counts (they could not be read) the lists still show.
 */
export function StartOverLists({ deletes }: { deletes: readonly StartOverLineText[] | null }) {
  return (
    <>
      {list('start-over-deletes', 'Deletes', deletes ?? UNCOUNTED)}
      {list('start-over-keeps', 'Keeps', KEPT)}
    </>
  );
}
