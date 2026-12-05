/**
 * Grouped questions in plain words (UI run 5, contracts §A): one card per merchant or payee, one
 * tap files every open question in it and saves the rule. Pure, so every line is tested.
 */
import { formatMoneyWhole } from '@nett/core/money.ts';
import type { OptionAction, QuestionOption } from '@nett/core/types.ts';
import type {
  AnswerGroupResult,
  QuestionGroup,
  ReviewProgress,
  ReviewQueue,
} from '@nett/server/contracts.ts';
import type { AnswerFeedback } from './answer-feedback';
import type { CustomAnswer } from './answers';
import { splitOptions } from './options';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

function month(date: string): string {
  return MONTHS[Number(date.slice(5, 7)) - 1] ?? '';
}

/** 'Nov', 'Aug–Nov', 'Aug–Nov 2025', 'Dec 2025–Feb 2026': the year only when it is not this one. */
export function monthSpan(first: string, last: string, today: string): string {
  const [firstYear, lastYear, thisYear] = [first.slice(0, 4), last.slice(0, 4), today.slice(0, 4)];
  const sameMonth = first.slice(0, 7) === last.slice(0, 7);
  if (firstYear !== lastYear) return `${month(first)} ${firstYear}–${month(last)} ${lastYear}`;
  const span = sameMonth ? month(first) : `${month(first)}–${month(last)}`;
  return lastYear === thisYear ? span : `${span} ${lastYear}`;
}

/** '41 times · Rs 18,450 · Aug–Nov': how often, how much (whole units), over which months. */
export function groupFacts(
  group: Pick<QuestionGroup, 'count' | 'total' | 'firstDate' | 'lastDate'>,
  today: string,
): string {
  const span = monthSpan(group.firstDate, group.lastDate, today);
  return `${group.count} times · ${formatMoneyWhole(group.total)} · ${span}`;
}

/**
 * The answers a group offers: only those a rule can follow (a group answer always saves one), the
 * best guess first. "Something else" stays apart, as on every question card.
 */
export function groupChoices(
  options: readonly QuestionOption[],
  bestOptionId: string,
): { choices: QuestionOption[]; other: QuestionOption | null } {
  const { choices, other } = splitOptions(options);
  const rulable = choices.filter((o) => o.rulable);
  const best = rulable.filter((o) => o.id === bestOptionId);
  return { choices: [...best, ...rulable.filter((o) => o.id !== bestOptionId)], other };
}

/** The answers that file a payment, so a rule can follow them: the only ones a group takes. */
export type FilingAnswer = Extract<
  CustomAnswer,
  { type: 'categorize' | 'person' | 'split' | 'transfer' | 'income' }
>;

const FILING_TYPES: ReadonlySet<OptionAction['type']> = new Set([
  'categorize',
  'person',
  'split',
  'transfer',
  'income',
]);

function isFiling(action: OptionAction): action is FilingAnswer {
  return FILING_TYPES.has(action.type);
}

/**
 * What a tap on a group's option sends: the action the card showed, never its option id. Ids are
 * positions in one member's list ('a'..'d'), and the server reads them from the group's newest
 * member at answer time; a payment that arrived since (or a member answered elsewhere) can put
 * another answer at that position. Null for an option that cannot file the group.
 */
export function groupAnswer(
  options: readonly QuestionOption[],
  optionId: string,
): { custom: FilingAnswer } | null {
  const option = options.find((o) => o.id === optionId);
  return option !== undefined && isFiling(option.action) ? { custom: option.action } : null;
}

/** One id per thing to answer: a group's representative question, then every other question. */
export function queueIds(queue: {
  groups: readonly Pick<ReviewQueue['groups'][number], 'representativeQuestionId'>[];
  singles: readonly Pick<ReviewQueue['singles'][number], 'id'>[];
}): string[] {
  return [...queue.groups.map((g) => g.representativeQuestionId), ...queue.singles.map((q) => q.id)];
}

/** 'Teach Nett: 12 of 38 merchants'. */
export function progressText(progress: ReviewProgress): string {
  return `Teach Nett: ${progress.taught} of ${progress.total} ${progress.total === 1 ? 'merchant' : 'merchants'}`;
}

/**
 * The progress to show: the server's, plus groups answered here it still lists (on their way).
 * The server has no progress once no group is open; after the last group answered here it stays
 * at all taught (lastTotal of lastTotal) rather than vanish at the moment it is done.
 */
export function shownProgress(
  server: ReviewProgress | null,
  openKeys: readonly string[],
  answeredHere: ReadonlySet<string>,
  lastTotal: number | null,
): ReviewProgress | null {
  if (server !== null) {
    const pending = openKeys.filter((k) => answeredHere.has(k)).length;
    return { taught: Math.min(server.taught + pending, server.total), total: server.total };
  }
  if (answeredHere.size === 0 || lastTotal === null) return null;
  return { taught: lastTotal, total: lastTotal };
}

/** The toast after a group answer: 'Filed 41' (the card's count), the rule it saved, and Undo. */
export function groupFeedback(result: AnswerGroupResult, cardCount: number): AnswerFeedback {
  // The result lists the group's members and every other open question the new rule filed; the
  // ids cannot tell them apart, so "Filed" says what the card promised (fewer when some were
  // answered elsewhere first) and the rest is said as what the rule matched.
  const resolved = result.resolvedQuestionIds.length;
  const filed = Math.min(cardCount, resolved);
  const more = resolved - filed;
  const saved = `Saved as a rule: ${result.rule.summary}.`;
  return {
    message: `Filed ${filed}`,
    description: more === 0 ? saved : `${saved} It also filed ${more} more the rule matched.`,
    undoRuleId: result.rule.id,
  };
}
