/** Undo of an entry just made (D-070): the version and the decision, without a database. */
import { describe, expect, it } from 'vitest';
import type { EntryLine, EntryState } from '../../../src/engine/undo-check.ts';
import {
  entryVersionOf,
  formatVersion,
  isUndoFlow,
  parseVersion,
  UNDO_REASONS,
  undoDecision,
  versionTexts,
} from '../../../src/engine/undo-check.ts';

const REASON = UNDO_REASONS.add;
const CASH = '11111111-1111-4111-8111-111111111111';
const FOOD = '22222222-2222-4222-8222-222222222222';

function line(id: string, accountId: string, amountMinor: string, extra: Partial<EntryLine> = {}): EntryLine {
  return { id, accountId, amountMinor, currency: 'LKR', clearState: null, statementRowId: null, ...extra };
}

/** A cash spend's two lines; `cash` changes the cash line (cleared, moved, …). */
function spendLines(cash: Partial<EntryLine> = {}, amountMinor = '85000'): EntryLine[] {
  return [line('b-line', CASH, `-${amountMinor}`, cash), line('a-line', FOOD, amountMinor)];
}

function fresh(overrides: Partial<EntryState> = {}): EntryState {
  return {
    state: 'confirmed',
    voidReason: null,
    updatedAt: '1796384400000000',
    lines: spendLines(),
    evidence: [{ id: 'e1', role: 'manual' }],
    linkIds: [],
    questions: [],
    countId: null,
    cashCounts: [{ accountId: CASH, counts: 0 }],
    ...overrides,
  };
}

async function decide(now: EntryState, then: EntryState = now) {
  return undoDecision(now, { current: await entryVersionOf(now), given: await entryVersionOf(then) }, REASON);
}

describe('undo flows and reasons', () => {
  it('stores the iPhone app’s reason for each flow', () => {
    expect(UNDO_REASONS).toStrictEqual({
      add: 'added by mistake',
      cash_count: 'Cash count undone',
      settle: 'Settlement undone',
    });
  });

  it.each(['add', 'cash_count', 'settle'])('knows %s', (flow) => {
    expect(isUndoFlow(flow)).toBe(true);
  });

  it.each(['void', 'toString', '', 'ADD'])('refuses %j', (flow) => {
    expect(isUndoFlow(flow)).toBe(false);
  });
});

describe('entry version', () => {
  it('is the same for the same state, whatever order the rows were read in', async () => {
    const state = fresh({
      evidence: [
        { id: 'e1', role: 'manual' },
        { id: 'e0', role: 'receipt' },
      ],
    });
    const shuffled = { ...state, lines: state.lines.toReversed(), evidence: state.evidence.toReversed() };
    await expect(entryVersionOf(shuffled)).resolves.toStrictEqual(await entryVersionOf(state));
  });

  it.each<[string, Partial<EntryState>]>([
    ['an edit of the row', { updatedAt: '1796384400000001' }],
    ['the state', { state: 'estimated' }],
    ['a question', { questions: [{ id: 'q1', status: 'answered' }] }],
    [
      'a receipt',
      {
        evidence: [
          { id: 'e1', role: 'manual' },
          { id: 'e2', role: 'receipt' },
        ],
      },
    ],
    ['re-filed lines', { lines: [line('c-line', CASH, '-85000'), line('d-line', FOOD, '85000')] }],
    ['a moved line', { lines: spendLines({ accountId: FOOD }) }],
    ['a cash count of its own', { countId: 'count-1' }],
  ])('moves the entry part with %s', async (_what, change) => {
    const base = await entryVersionOf(fresh());
    const moved = await entryVersionOf(fresh(change));
    expect(moved.entry).not.toBe(base.entry);
  });

  it('moves only the cash part when its cash place is counted again', async () => {
    const base = await entryVersionOf(fresh());
    const counted = await entryVersionOf(fresh({ cashCounts: [{ accountId: CASH, counts: 1 }] }));
    expect(counted.entry).toBe(base.entry);
    expect(counted.cash).not.toBe(base.cash);
  });

  it('keeps exact amounts as text, never as floats', () => {
    const big = fresh({ lines: spendLines({}, '9007199254740993') });
    expect(versionTexts(big).entry).toContain('9007199254740993');
  });

  it('round-trips through its string', async () => {
    const version = await entryVersionOf(fresh());
    expect(parseVersion(formatVersion(version))).toStrictEqual(version);
  });

  it.each([
    '',
    'abc',
    'a.b',
    'fixture',
    `${'a'.repeat(64)}.${'b'.repeat(64)}.c`,
    `${'A'.repeat(64)}.${'b'.repeat(64)}`,
  ])('reads %j as no version', (text) => {
    expect(parseVersion(text)).toBeNull();
  });
});

describe('undoDecision', () => {
  it('voids an entry that is exactly as it was saved', async () => {
    await expect(decide(fresh())).resolves.toStrictEqual({ kind: 'void' });
  });

  it('treats a second Undo of the entry it voided as done, not as a refusal', async () => {
    const voided = fresh({ state: 'void', voidReason: REASON, updatedAt: '1796384400000009' });
    await expect(decide(voided, fresh())).resolves.toStrictEqual({ kind: 'already_undone' });
  });

  it('refuses an entry voided some other way', async () => {
    const voided = fresh({ state: 'void', voidReason: 'duplicate' });
    await expect(decide(voided, fresh())).resolves.toStrictEqual({ kind: 'refuse', refusal: 'already_void' });
  });

  it.each<[string, Partial<EntryLine>]>([
    ['cleared by a row', { clearState: 'cleared', statementRowId: 'row-1' }],
    ['folded into an opening balance', { clearState: 'opening' }],
  ])('refuses a line %s, even with an unchanged version', async (_what, cash) => {
    await expect(decide(fresh({ lines: spendLines(cash) }))).resolves.toStrictEqual({
      kind: 'refuse',
      refusal: 'statement',
    });
  });

  it.each(['sms', 'statement_row'])('refuses once %s evidence was matched to it', async (role) => {
    const matched = fresh({
      evidence: [
        { id: 'e1', role: 'manual' },
        { id: 'e9', role },
      ],
    });
    await expect(decide(matched)).resolves.toStrictEqual({ kind: 'refuse', refusal: 'bank_message' });
  });

  it('refuses once another payment is linked to it', async () => {
    await expect(decide(fresh({ linkIds: ['link-1'] }))).resolves.toStrictEqual({
      kind: 'refuse',
      refusal: 'linked',
    });
  });

  it('refuses an entry whose row was edited', async () => {
    const edited = fresh({ updatedAt: '1796384400000002' });
    await expect(decide(edited, fresh())).resolves.toStrictEqual({ kind: 'refuse', refusal: 'changed' });
  });

  it('refuses an entry whose question was answered', async () => {
    const answered = fresh({ questions: [{ id: 'q1', status: 'answered' }] });
    const asked = fresh({ questions: [{ id: 'q1', status: 'open' }] });
    await expect(decide(answered, asked)).resolves.toStrictEqual({ kind: 'refuse', refusal: 'changed' });
  });

  it('refuses when its cash place was counted again after it', async () => {
    const recounted = fresh({ cashCounts: [{ accountId: CASH, counts: 1 }] });
    await expect(decide(recounted, fresh())).resolves.toStrictEqual({
      kind: 'refuse',
      refusal: 'counted_since',
    });
  });

  it('refuses a version that is missing or not one', async () => {
    const now = fresh();
    const current = await entryVersionOf(now);
    expect(undoDecision(now, { current, given: null }, REASON)).toStrictEqual({
      kind: 'refuse',
      refusal: 'changed',
    });
  });
});
