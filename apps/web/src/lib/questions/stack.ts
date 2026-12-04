/**
 * Client overlay for the question stack.
 *
 * The server's review queue is the source of truth (question ids in priority order). The client
 * keeps a small overlay on top of it: answered questions are hidden immediately (optimistic),
 * skipped ones move to the back, and a cursor remembers which card is in front. Because the
 * overlay only ever filters/reorders the server list, a refresh that removes answered questions
 * or adds new ones can never produce a stale or duplicated card.
 */

import { sectionHeading } from '@/lib/focus-after-removal';

/**
 * Where focus goes once the front question has been answered (voided, filed under Something else)
 * and its card has left: the next card's question (QuestionCard's `question-<id>` heading), else the
 * section's heading (the owner's rule, D-115). Asked when the sheet closes, since the next card
 * only renders after the answer.
 */
export function stackFocusTarget(root: Element | null): HTMLElement | null {
  if (root === null) return null;
  return root.querySelector<HTMLElement>('[id^="question-"]') ?? sectionHeading(root);
}

export interface StackState {
  /** Answered (in flight or confirmed) or auto-resolved: never shown again in this session. */
  readonly hidden: readonly string[];
  /** Answers sent to the server and not settled yet. */
  readonly pending: readonly string[];
  /** Skipped questions, in skip order; shown after the rest. */
  readonly skipped: readonly string[];
  /** The card in front. May point at a question that is gone; currentId() falls back. */
  readonly cursor: string | null;
}

export type StackAction =
  | { type: 'answer'; id: string }
  | { type: 'settled'; id: string }
  | { type: 'restore'; id: string }
  | { type: 'hideMany'; ids: readonly string[] }
  | { type: 'skip'; id: string }
  | { type: 'go'; direction: -1 | 1 }
  | { type: 'focus'; id: string };

/** The ids of a server list of questions, in order. */
export function questionIds(questions: readonly { id: string }[]): string[] {
  return questions.map((q) => q.id);
}

export function initialStack(): StackState {
  return { hidden: [], pending: [], skipped: [], cursor: null };
}

/** The stack as opened from a `/questions?q=` link: that question in front while it is open. */
export function openedStack(serverIds: readonly string[], focusId: string | null): StackState {
  const state = initialStack();
  if (focusId === null || !serverIds.includes(focusId)) return state;
  return stackReducer(state, { type: 'focus', id: focusId }, serverIds);
}

/** A link to a question that is no longer open (answered elsewhere, or resolved by a rule). */
export function linkMissed(serverIds: readonly string[], focusId: string | null): boolean {
  return focusId !== null && !serverIds.includes(focusId);
}

export function visibleIds(serverIds: readonly string[], state: StackState): string[] {
  const hidden = new Set(state.hidden);
  const skipped = new Set(state.skipped);
  const present = new Set(serverIds);
  const front = serverIds.filter((id) => !hidden.has(id) && !skipped.has(id));
  const back = state.skipped.filter((id) => present.has(id) && !hidden.has(id));
  return [...front, ...back];
}

export function currentId(serverIds: readonly string[], state: StackState): string | null {
  const visible = visibleIds(serverIds, state);
  if (state.cursor !== null && visible.includes(state.cursor)) return state.cursor;
  return visible[0] ?? null;
}

/** The nearest neighbour of `id` in `order` that is not removed: forward first, then backward. */
function neighbour(order: readonly string[], id: string, removed: ReadonlySet<string>): string | null {
  const at = order.indexOf(id);
  if (at === -1) return null;
  for (let i = at + 1; i < order.length; i += 1) {
    const candidate = order[i];
    if (candidate !== undefined && !removed.has(candidate)) return candidate;
  }
  for (let i = at - 1; i >= 0; i -= 1) {
    const candidate = order[i];
    if (candidate !== undefined && !removed.has(candidate)) return candidate;
  }
  return null;
}

function without(list: readonly string[], ids: ReadonlySet<string>): string[] {
  return list.filter((id) => !ids.has(id));
}

function hide(state: StackState, ids: readonly string[], serverIds: readonly string[]): StackState {
  const removed = new Set(ids);
  const before = visibleIds(serverIds, state);
  const current = currentId(serverIds, state);
  const cursor = current !== null && removed.has(current) ? neighbour(before, current, removed) : current;
  return {
    ...state,
    hidden: [...without(state.hidden, removed), ...ids],
    skipped: without(state.skipped, removed),
    cursor,
  };
}

export function stackReducer(
  state: StackState,
  action: StackAction,
  serverIds: readonly string[],
): StackState {
  switch (action.type) {
    case 'answer': {
      const next = hide(state, [action.id], serverIds);
      return { ...next, pending: [...without(state.pending, new Set([action.id])), action.id] };
    }
    case 'settled': {
      return { ...state, pending: without(state.pending, new Set([action.id])) };
    }
    case 'restore': {
      const ids = new Set([action.id]);
      return {
        ...state,
        hidden: without(state.hidden, ids),
        pending: without(state.pending, ids),
        cursor: action.id,
      };
    }
    case 'hideMany': {
      return hide(state, action.ids, serverIds);
    }
    case 'skip': {
      const before = visibleIds(serverIds, state);
      if (!before.includes(action.id)) return state;
      const current = currentId(serverIds, state);
      const skipped = [...without(state.skipped, new Set([action.id])), action.id];
      const after = visibleIds(serverIds, { ...state, skipped });
      let cursor = current;
      if (current === action.id) {
        const at = before.indexOf(action.id);
        cursor = before[at + 1] ?? after.find((id) => id !== action.id) ?? action.id;
      }
      return { ...state, skipped, cursor };
    }
    case 'go': {
      const visible = visibleIds(serverIds, state);
      const current = currentId(serverIds, state);
      if (current === null) return state;
      const at = Math.min(Math.max(visible.indexOf(current) + action.direction, 0), visible.length - 1);
      return { ...state, cursor: visible[at] ?? current };
    }
    case 'focus': {
      return { ...state, cursor: action.id };
    }
    default: {
      return state;
    }
  }
}
