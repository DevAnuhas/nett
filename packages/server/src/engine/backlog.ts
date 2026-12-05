/**
 * Progress through the review backlog, "Teach Nett: <taught> of <total>" (D-049 as amended). Pure.
 *
 * Input: how the number of open questions of each group changed over time (+n when questions were
 * raised, -n when they were resolved; `questions.created_at` and `resolved_at`), keyed exactly as
 * the queue groups them (group key, kind, currency). A key is a group while two or more of its
 * questions are open at once. The backlog is the run of groups, overlapping one another, that
 * reaches today: it starts when the earliest of them formed and ends once none is open. Total counts
 * every key that formed a group in it, once; taught counts those with no open group now.
 *
 * So, while groups stay open: answering a group raises taught (total stays), answering a single
 * changes nothing, new groups raise total, and only Undo (the group is open again) lowers taught.
 */
import type { ReviewProgress } from '../contracts.ts';

export interface OpenDelta {
  key: string;
  /** ISO 8601 instant (every one in the same form, so they compare as strings). */
  at: string;
  /** Questions raised (+) or resolved (-) at that instant. */
  delta: number;
}

interface Span {
  key: string;
  start: string;
  /** Null while the group is open. */
  end: string | null;
}

/** The changes of one key, one per instant (raised and resolved at once cancel out), in time order. */
function perInstant(deltas: readonly OpenDelta[]): Map<string, [string, number][]> {
  const byKey = new Map<string, Map<string, number>>();
  for (const d of deltas) {
    const instants = byKey.get(d.key) ?? new Map<string, number>();
    instants.set(d.at, (instants.get(d.at) ?? 0) + d.delta);
    byKey.set(d.key, instants);
  }
  return new Map(
    [...byKey].map(([key, instants]) => [key, [...instants].toSorted(([a], [b]) => (a < b ? -1 : 1))]),
  );
}

/** The periods in which each key had two or more open questions. */
function groupSpans(deltas: readonly OpenDelta[]): Span[] {
  const spans: Span[] = [];
  for (const [key, changes] of perInstant(deltas)) {
    let open = 0;
    let start: string | null = null;
    for (const [at, delta] of changes) {
      open += delta;
      if (start === null && open >= 2) start = at;
      if (start !== null && open < 2) {
        spans.push({ key, start, end: at });
        start = null;
      }
    }
    if (start !== null) spans.push({ key, start, end: null });
  }
  return spans;
}

/** When the backlog began: the earliest start among the groups chained to the open ones. */
function backlogStart(spans: readonly Span[], open: readonly Span[]): string {
  const [first = ''] = open.map((s) => s.start).toSorted();
  let start = first;
  for (;;) {
    const before = start;
    const [earlier] = spans
      .filter((s) => s.start < before && s.end !== null && s.end >= before)
      .map((s) => s.start)
      .toSorted();
    if (earlier === undefined) return start;
    start = earlier;
  }
}

export function backlogProgress(deltas: readonly OpenDelta[]): ReviewProgress | null {
  const spans = groupSpans(deltas);
  const open = spans.filter((s) => s.end === null);
  if (open.length === 0) return null;
  const start = backlogStart(spans, open);
  const formed = new Set(spans.filter((s) => s.start >= start).map((s) => s.key));
  const stillOpen = new Set(open.map((s) => s.key));
  return { taught: [...formed].filter((k) => !stillOpen.has(k)).length, total: formed.size };
}
