/** Undo of an entry just made (D-070): the version and the decision, without a database. */
import { describe, expect, it } from 'vitest';
import type { EntryLine, EntryState } from '../../../src/engine/undo-check.ts';
import {
  entryVersionOf,
  flowMismatch,
  formatVersion,
  isUndoFlow,
  issuedFor,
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
    kind: 'purchase',
    state: 'confirmed',
    voidReason: null,
    updatedAt: '1796384400000000',
    lines: spendLines(),
    evidence: [{ id: 'e1', role: 'manual' }],
    feedLinks: [],
    linkIds: [],
    questions: [],
    countId: null,
    cashCounts: [{ accountId: CASH, counts: 0 }],
    ...overrides,
  };
}

async function decide(now: EntryState, then: EntryState = now) {
  return undoDecision(
    now,
    { current: await entryVersionOf(now, 'add'), given: await entryVersionOf(then, 'add') },
    REASON,
  );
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
    await expect(entryVersionOf(shuffled, 'add')).resolves.toStrictEqual(await entryVersionOf(state, 'add'));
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
    const base = await entryVersionOf(fresh(), 'add');
    const moved = await entryVersionOf(fresh(change), 'add');
    expect(moved.entry).not.toBe(base.entry);
  });

  it('moves only the cash part when its cash place is counted again', async () => {
    const base = await entryVersionOf(fresh(), 'add');
    const counted = await entryVersionOf(fresh({ cashCounts: [{ accountId: CASH, counts: 1 }] }), 'add');
    expect(counted.entry).toBe(base.entry);
    expect(counted.cash).not.toBe(base.cash);
  });

  it('keeps exact amounts as text, never as floats', () => {
    const big = fresh({ lines: spendLines({}, '9007199254740993') });
    expect(versionTexts(big, 'add').entry).toContain('9007199254740993');
  });

  it('round-trips through its string', async () => {
    const version = await entryVersionOf(fresh(), 'add');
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

  it('undoes an entry whose SMS a bank feed hold settled into it, which voiding gives back', async () => {
    const settled = fresh({
      evidence: [
        { id: 'e1', role: 'manual' },
        { id: 'e9', role: 'sms', settled: true },
      ],
    });
    await expect(decide(settled)).resolves.toStrictEqual({ kind: 'void' });
    const joined = fresh({
      evidence: [
        { id: 'e1', role: 'manual' },
        { id: 'e9', role: 'sms' },
      ],
    });
    await expect(decide(joined)).resolves.toStrictEqual({ kind: 'refuse', refusal: 'bank_message' });
    // The flag is not part of the version: a ticket issued before settling still matches.
    expect(versionTexts(settled, 'add').entry).toBe(versionTexts(joined, 'add').entry);
  });

  it('refuses once a bank feed event is linked to it, as a bank message', async () => {
    const linked = fresh({ feedLinks: ['source-1:event:feed-1'] });
    await expect(decide(linked, linked)).resolves.toStrictEqual({ kind: 'refuse', refusal: 'bank_message' });
  });

  it('keeps the version of an entry the feed never touched, and moves it once the feed links one', async () => {
    const untouched = versionTexts(fresh(), 'add').entry;
    expect(untouched).not.toContain('feed');
    expect(JSON.parse(untouched)).not.toHaveProperty('feed');
    const linked = fresh({ feedLinks: ['source-1:event:feed-1'] });
    expect(JSON.parse(versionTexts(linked, 'add').entry)).toHaveProperty('feed', ['source-1:event:feed-1']);
    await expect(entryVersionOf(linked, 'add')).resolves.not.toStrictEqual(
      await entryVersionOf(fresh(), 'add'),
    );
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
    const current = await entryVersionOf(now, 'add');
    expect(undoDecision(now, { current, given: null }, REASON)).toStrictEqual({
      kind: 'refuse',
      refusal: 'changed',
    });
  });
});

describe('flows and the version they issue', () => {
  it('issues a different version for each flow, so a ticket names its flow', async () => {
    const state = fresh({ kind: 'settlement' });
    const add = await entryVersionOf(state, 'add');
    const settle = await entryVersionOf(state, 'settle');
    expect(add.entry).not.toBe(settle.entry);
    await expect(issuedFor(state, settle)).resolves.toBe('settle');
    await expect(issuedFor(state, add)).resolves.toBe('add');
  });

  it('says a changed or missing version was issued for no flow', async () => {
    const before = await entryVersionOf(fresh(), 'add');
    await expect(issuedFor(fresh({ updatedAt: '1796384400000005' }), before)).resolves.toBeNull();
    await expect(issuedFor(fresh(), null)).resolves.toBeNull();
  });

  it.each<[string, Partial<EntryState>, 'add' | 'cash_count' | 'settle', string | null]>([
    ['a spend under Add', {}, 'add', null],
    ['a settlement under Add (a person owes all of it)', { kind: 'settlement' }, 'add', null],
    ['a settlement under Settle up', { kind: 'settlement' }, 'settle', null],
    ['a spend under Settle up', {}, 'settle', 'this is not a settlement'],
    ['a count under Count cash', { kind: 'cash_gap', countId: 'c1' }, 'cash_count', null],
    ['a count under Add', { kind: 'cash_gap', countId: 'c1' }, 'add', 'this is a cash count, not an entry'],
    ['a spend under Count cash', {}, 'cash_count', 'this is not a cash count'],
  ])('fits %s', (_what, overrides, flow, refusal) => {
    expect(flowMismatch(fresh(overrides), flow)).toBe(refusal);
  });
});
