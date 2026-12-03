/**
 * Grouping the open questions (contracts-5 §A). Pure. A group is two or more open classify
 * questions with the same group key (core questionGroupKey), the same kind and one currency: one
 * answer and one rule file them all, and totals never mix currencies. Everything else is single.
 */
import type { QuestionKind } from '@nett/core/types.ts';

/** One open question, as the queue needs it. */
export interface QueueEntry {
  id: string;
  kind: QuestionKind;
  groupKey: string | null;
  currency: string | null;
  amountMinor: number | null;
  /** YYYY-MM-DD of the transaction the question is about. */
  purchaseDate: string | null;
  createdAt: string;
}

export interface GroupDraft {
  /** The key clients answer with: the group key, plus `#<kind>#<currency>` when the key splits. */
  key: string;
  baseKey: string;
  kind: QuestionKind;
  currency: string;
  /** Newest first: the first is the representative. */
  members: QueueEntry[];
  /** Sum of the members' absolute amounts. */
  total: number;
  firstDate: string;
  lastDate: string;
}

/** Only these kinds group: their answers can become a rule. */
const GROUPED: ReadonlySet<QuestionKind> = new Set(['categorize', 'transfer_or_spend']);
const MAX_KEY = 300;
const SPLIT = /^(?<base>.+)#(?<kind>categorize|transfer_or_spend)#(?<currency>[A-Z]{3})$/u;
const BASE = /^(?:m:(?:debit|credit):.+|d:(?:debit|credit):[^:]*:.+)$/u;

export type Groupable = QueueEntry & {
  groupKey: string;
  currency: string;
  amountMinor: number;
  purchaseDate: string;
};

export function groupable(e: QueueEntry): e is Groupable {
  return (
    GROUPED.has(e.kind) &&
    e.groupKey !== null &&
    e.currency !== null &&
    e.amountMinor !== null &&
    e.purchaseDate !== null
  );
}

/** Newest first: purchase date, then when the question was raised, then id (a total order). */
export function newestFirst(a: Groupable, b: Groupable): number {
  if (a.purchaseDate !== b.purchaseDate) return a.purchaseDate < b.purchaseDate ? 1 : -1;
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
  return a.id < b.id ? 1 : -1;
}

function draftOf(baseKey: string, members: Groupable[], split: boolean): GroupDraft {
  const sorted = members.toSorted(newestFirst);
  const [newest] = sorted;
  const oldest = sorted.at(-1);
  if (newest === undefined || oldest === undefined) throw new Error('empty group');
  return {
    key: split ? `${baseKey}#${newest.kind}#${newest.currency}` : baseKey,
    baseKey,
    kind: newest.kind,
    currency: newest.currency,
    members: sorted,
    total: sorted.reduce((sum, m) => sum + Math.abs(m.amountMinor), 0),
    firstDate: oldest.purchaseDate,
    lastDate: newest.purchaseDate,
  };
}

function byTotalCountKey(a: GroupDraft, b: GroupDraft): number {
  if (a.total !== b.total) return b.total - a.total;
  if (a.members.length !== b.members.length) return b.members.length - a.members.length;
  if (a.key === b.key) return 0;
  return a.key < b.key ? -1 : 1;
}

/** Groups (two or more members, sorted) and singles (in the order given). */
export function groupQueue(entries: readonly QueueEntry[]): { groups: GroupDraft[]; singles: QueueEntry[] } {
  const buckets = new Map<string, Map<string, Groupable[]>>();
  for (const e of entries) {
    if (!groupable(e)) continue;
    const parts = buckets.get(e.groupKey) ?? new Map<string, Groupable[]>();
    const part = `${e.kind}#${e.currency}`;
    parts.set(part, [...(parts.get(part) ?? []), e]);
    buckets.set(e.groupKey, parts);
  }
  const groups: GroupDraft[] = [];
  const grouped = new Set<string>();
  for (const [baseKey, parts] of buckets) {
    const big = [...parts.values()].filter((members) => members.length >= 2);
    for (const members of big) {
      groups.push(draftOf(baseKey, members, big.length > 1));
      for (const m of members) grouped.add(m.id);
    }
  }
  return {
    groups: groups.toSorted(byTotalCountKey),
    singles: entries.filter((e) => !grouped.has(e.id)),
  };
}

/** The name a group shows: the merchant, else the description pattern (the key after its prefix). */
export function groupLabel(baseKey: string): string {
  const parts = baseKey.split(':');
  return parts[0] === 'd' ? parts.slice(3).join(':') : parts.slice(2).join(':');
}

/** A key a client answers with: its group key, and the kind and currency when the key split. */
export function parseGroupKey(
  key: string,
): { base: string; kind: QuestionKind | null; currency: string | null } | null {
  if (key.length > MAX_KEY) return null;
  const split = SPLIT.exec(key)?.groups;
  const base = split?.base ?? key;
  if (!BASE.test(base)) return null;
  const kind = split?.kind;
  return {
    base,
    kind: kind === 'categorize' || kind === 'transfer_or_spend' ? kind : null,
    currency: split?.currency ?? null,
  };
}

export type GroupKeyParts = NonNullable<ReturnType<typeof parseGroupKey>>;

/**
 * The group a key names, recomputed from the open questions now (answerGroup), or why there is
 * none: `none` (no open member), `too_few` (one left: answer it as a single) or `split` (a plain key
 * whose questions now form several groups: read the queue again). A split key names its part by
 * kind and currency, so it still works once the other part is gone.
 */
export function findGroup(
  key: GroupKeyParts,
  entries: readonly QueueEntry[],
): { group: GroupDraft } | { problem: 'none' | 'too_few' | 'split' } {
  const members = entries
    .filter((e) => groupable(e))
    .filter(
      (e) =>
        e.groupKey === key.base &&
        (key.kind === null || e.kind === key.kind) &&
        (key.currency === null || e.currency === key.currency),
    );
  if (members.length === 0) return { problem: 'none' };
  const { groups } = groupQueue(members);
  const [group] = groups;
  if (groups.length > 1) return { problem: 'split' };
  return group === undefined ? { problem: 'too_few' } : { group };
}

/** Slots the queue keeps for single questions when groups would fill it (up to this many). */
export const SINGLES_SHARE = 10;

/**
 * How many groups and singles a queue of `limit` shows: groups first, but while there are groups,
 * min(10, singles, limit - 1) slots stay for the singles, so a long history never hides every
 * single question. Without groups, singles take the whole limit.
 */
export function queueSlots(
  groups: number,
  singles: number,
  limit: number,
): { groups: number; singles: number } {
  const kept = groups === 0 ? 0 : Math.max(0, Math.min(SINGLES_SHARE, singles, limit - 1));
  const shownGroups = Math.min(groups, limit - kept);
  return { groups: shownGroups, singles: Math.min(singles, limit - shownGroups) };
}
