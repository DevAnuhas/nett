import { describe, expect, it } from 'vitest';
import { array, assert, constantFrom, integer, property, record, uniqueArray, string } from 'fast-check';
import { currentId, initialStack, linkMissed, openedStack, stackReducer, visibleIds } from './stack.ts';
import type { StackAction, StackState } from './stack.ts';

const IDS = ['q1', 'q2', 'q3', 'q4'];

function run(actions: StackAction[], ids: readonly string[] = IDS): StackState {
  let state = initialStack();
  for (const action of actions) state = stackReducer(state, action, ids);
  return state;
}

describe('visibleIds', () => {
  it('keeps server order', () => {
    expect(visibleIds(IDS, initialStack())).toStrictEqual(IDS);
  });

  it('hides answered questions, pending or done', () => {
    const s = run([
      { type: 'answer', id: 'q2' },
      { type: 'answer', id: 'q3' },
      { type: 'settled', id: 'q3' },
    ]);
    expect(visibleIds(IDS, s)).toStrictEqual(['q1', 'q4']);
  });

  it('moves skipped questions to the end in skip order', () => {
    const s = run([
      { type: 'skip', id: 'q1' },
      { type: 'skip', id: 'q3' },
    ]);
    expect(visibleIds(IDS, s)).toStrictEqual(['q2', 'q4', 'q1', 'q3']);
  });

  it('ignores overlay entries the server no longer has', () => {
    const s = run([{ type: 'skip', id: 'q1' }]);
    expect(visibleIds(['q2', 'q5'], s)).toStrictEqual(['q2', 'q5']);
  });

  it('shows questions that arrive after a refresh', () => {
    const s = run([{ type: 'answer', id: 'q1' }]);
    expect(visibleIds(['q1', 'q2', 'q9'], s)).toStrictEqual(['q2', 'q9']);
  });
});

describe('currentId', () => {
  it('starts on the first question', () => {
    expect(currentId(IDS, initialStack())).toBe('q1');
  });

  it('is null when there is nothing to ask', () => {
    expect(currentId([], initialStack())).toBeNull();
    expect(currentId(['q1'], run([{ type: 'answer', id: 'q1' }], ['q1']))).toBeNull();
  });

  it('moves to the next question after answering', () => {
    expect(currentId(IDS, run([{ type: 'answer', id: 'q1' }]))).toBe('q2');
  });

  it('moves back to the previous one when the last is answered', () => {
    const s = run([
      { type: 'go', direction: 1 },
      { type: 'go', direction: 1 },
      { type: 'go', direction: 1 },
      { type: 'answer', id: 'q4' },
    ]);
    expect(currentId(IDS, s)).toBe('q3');
  });

  it('follows the next question after a skip', () => {
    expect(currentId(IDS, run([{ type: 'skip', id: 'q1' }]))).toBe('q2');
  });

  it('stays put when skipping the only question', () => {
    expect(currentId(['q1'], run([{ type: 'skip', id: 'q1' }], ['q1']))).toBe('q1');
  });

  it('clamps navigation at both ends', () => {
    expect(currentId(IDS, run([{ type: 'go', direction: -1 }]))).toBe('q1');
    const s = run(Array.from({ length: 9 }, () => ({ type: 'go', direction: 1 }) as const));
    expect(currentId(IDS, s)).toBe('q4');
  });

  it('falls back to the first visible question when the current one disappears', () => {
    const s = run([{ type: 'go', direction: 1 }]);
    expect(currentId(['q1', 'q3'], s)).toBe('q1');
  });

  it('returns to a question whose answer failed', () => {
    const s = run([
      { type: 'answer', id: 'q1' },
      { type: 'restore', id: 'q1' },
    ]);
    expect(visibleIds(IDS, s)).toStrictEqual(IDS);
    expect(currentId(IDS, s)).toBe('q1');
  });

  it('focuses a question explicitly', () => {
    expect(currentId(IDS, run([{ type: 'focus', id: 'q3' }]))).toBe('q3');
  });
});

describe('hideMany (auto-resolved by a new rule)', () => {
  it('hides every resolved question and keeps the cursor valid', () => {
    const s = run([
      { type: 'answer', id: 'q1' },
      { type: 'hideMany', ids: ['q2', 'q3'] },
    ]);
    expect(visibleIds(IDS, s)).toStrictEqual(['q4']);
    expect(currentId(IDS, s)).toBe('q4');
  });
});

describe('pendingCount', () => {
  it('counts answers still in flight', () => {
    const s = run([
      { type: 'answer', id: 'q1' },
      { type: 'answer', id: 'q2' },
      { type: 'settled', id: 'q1' },
    ]);
    expect(s.pending).toStrictEqual(['q2']);
  });
});

describe('invariants', () => {
  const rawAction = record({
    type: constantFrom('answer', 'settled', 'restore', 'skip', 'go', 'focus'),
    pick: integer({ min: 0, max: 5 }),
    direction: constantFrom(-1, 1),
  });

  it('current is always visible (or null when nothing is), with no duplicates', () => {
    assert(
      property(
        uniqueArray(string({ minLength: 1, maxLength: 3 }), { minLength: 0, maxLength: 6 }),
        array(rawAction, { maxLength: 30 }),
        (ids, raw) => {
          let state = initialStack();
          for (const a of raw) {
            state = stackReducer(state, toAction(a, ids), ids);
            expect(cursorIsValid(ids, state)).toBe(true);
            expect(hasNoStrangers(ids, state)).toBe(true);
          }
        },
      ),
    );
  });
});

interface RawAction {
  type: 'answer' | 'settled' | 'restore' | 'skip' | 'go' | 'focus';
  pick: number;
  direction: -1 | 1;
}

function toAction(a: RawAction, ids: readonly string[]): StackAction {
  if (a.type === 'go') return { type: 'go', direction: a.direction };
  return { type: a.type, id: ids[a.pick % Math.max(ids.length, 1)] ?? 'none' };
}

function cursorIsValid(ids: readonly string[], state: StackState): boolean {
  const visible = visibleIds(ids, state);
  const cur = currentId(ids, state);
  return visible.length === 0 ? cur === null : cur !== null && visible.includes(cur);
}

function hasNoStrangers(ids: readonly string[], state: StackState): boolean {
  const visible = visibleIds(ids, state);
  return new Set(visible).size === visible.length && visible.every((v) => ids.includes(v));
}

describe('openedStack (from a /questions?q= link)', () => {
  const ids = ['q1', 'q2', 'q3'];

  it('brings the linked question to the front, keeping the rest in order behind it', () => {
    const state = openedStack(ids, 'q3');
    expect(currentId(ids, state)).toBe('q3');
    expect(visibleIds(ids, state)).toStrictEqual(ids);
  });

  it('opens normally without a link, or when the linked question is gone', () => {
    expect(openedStack(ids, null)).toStrictEqual(initialStack());
    expect(openedStack(ids, 'answered')).toStrictEqual(initialStack());
  });
});

describe('linkMissed', () => {
  it('is true only for a link to a question that is no longer open', () => {
    expect(linkMissed(['q1'], 'q9')).toBe(true);
    expect(linkMissed([], 'q9')).toBe(true);
    expect(linkMissed(['q1'], 'q1')).toBe(false);
    expect(linkMissed(['q1'], null)).toBe(false);
  });
});
