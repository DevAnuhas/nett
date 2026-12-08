/**
 * The Rules screen's Undone section and its result row, from the web (parity with the iPhone app,
 * owner 4 Dec: "Rules, Undone section, web too"). Undo runs review.undoRule through
 * audited('web.undo_rule'); the rule stays listed, inactive, with the day it was undone; the count
 * the row shows is the number of payments now waiting in Questions.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RuleView, UndoRuleResult } from '../../../src/contracts.ts';
import { swapParsersForTests } from '../../../src/engine/parsers.ts';
import { importStatement } from '../../../src/imports.ts';
import { addRule, listRules, undoRule } from '../../../src/review.ts';
import { createBank, NOW, placeId, questionsOf } from '../engine/helpers.ts';
import { statementFile, testBank } from '../engine/testbank.ts';
import { asUser, createTestUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { outcomes } from '../platform/outcomes.ts';
import { asWeb, webAudit } from '../web-path.ts';

const UNDO_AT = new Date('2026-12-03T09:15:00.000Z');

async function undoOnWeb(user: TestUser, ruleId: string): Promise<UndoRuleResult> {
  return asWeb(
    user,
    { action: 'undo_rule', target: (r) => ({ type: 'rule', id: r.ruleId }), now: UNDO_AT },
    async (ctx) => undoRule(ctx, ruleId),
  );
}

async function ruleFor(user: TestUser, pattern: string, applyToExisting: boolean): Promise<RuleView> {
  return asUser(
    user,
    async (ctx) =>
      addRule(ctx, {
        matchField: 'description',
        matchOp: 'contains',
        pattern,
        action: { type: 'categorize', categoryId: await placeId(ctx, 'Eating out') },
        applyToExisting,
      }),
    { now: NOW },
  );
}

/** An owner whose November statement has three SAMPLE BAKERY payments, filed by a rule. */
async function workspace(label: string) {
  const user = await createTestUser(label);
  const account = '8000000931';
  await createBank(user, { name: 'Sample current', aliases: [{ kind: 'account_number', value: account }] });
  const bytes = statementFile({
    account,
    opening: 10_000_000,
    period: ['2026-11-01', '2026-11-30'],
    rows: [
      { date: '2026-11-05', desc: 'POS SAMPLE BAKERY', amount: -120_000 },
      { date: '2026-11-12', desc: 'POS SAMPLE BAKERY', amount: -95_000 },
      { date: '2026-11-19', desc: 'POS SAMPLE BAKERY', amount: -130_000 },
    ],
  });
  await asUser(
    user,
    async (ctx) => importStatement(ctx, { fileName: 'nov.txt', bytes, mimeType: 'text/plain', via: 'test' }),
    {
      now: NOW,
    },
  );
  const bakery = await ruleFor(user, 'SAMPLE BAKERY', true);
  return { user, bakery };
}

describe('undone rules on the web', () => {
  const users: TestUser[] = [];
  let restore: () => void;

  beforeAll(() => {
    restore = swapParsersForTests([testBank]);
  });

  afterAll(async () => {
    restore();
    await deleteTestUsers(...users);
  });

  it('keeps an undone rule listed with the day it was undone, and counts what went back to Questions', async () => {
    const { user, bakery } = await workspace('undone-list');
    users.push(user);
    const kept = await ruleFor(user, 'SAMPLE GYM', false);
    const before = await questionsOf(user);
    const undone = await undoOnWeb(user, bakery.id);
    expect(undone.revertedTransactionIds).toHaveLength(3);
    const after = await questionsOf(user);
    const waiting = after.filter((q) => !before.some((b) => b.id === q.id));
    expect(new Set(waiting.map((q) => q.transaction_id))).toStrictEqual(
      new Set(undone.revertedTransactionIds),
    );
    const rules = await asUser(user, async (ctx) => listRules(ctx));
    expect(rules.map((r) => [r.id, r.active, r.undoneAt])).toStrictEqual([
      [kept.id, true, null],
      [bakery.id, false, UNDO_AT.toISOString()],
    ]);
    await expect(webAudit(user, 'undo_rule')).resolves.toStrictEqual([
      { outcome: 'ok', targetType: 'rule', targetId: bakery.id, detail: {} },
    ]);
  });

  it('counts nothing for a rule that had filed nothing, and lists it as undone too', async () => {
    const user = await createTestUser('undone-empty');
    users.push(user);
    const rule = await ruleFor(user, 'SAMPLE NOTHING', false);
    await expect(undoOnWeb(user, rule.id)).resolves.toStrictEqual({
      ruleId: rule.id,
      revertedTransactionIds: [],
    });
    const rules = await asUser(user, async (ctx) => listRules(ctx));
    expect(rules.map((r) => [r.active, r.undoneAt])).toStrictEqual([[false, UNDO_AT.toISOString()]]);
  });

  it('refuses another owner’s rule, audits the refusal, and leaves the rule as it was', async () => {
    const { user: mine, bakery } = await workspace('undone-mine');
    const theirs = await createTestUser('undone-theirs');
    users.push(mine, theirs);
    await expect(outcomes([undoOnWeb(theirs, bakery.id)])).resolves.toStrictEqual(['not_found']);
    const audit = await webAudit(theirs, 'undo_rule');
    expect(audit.map((a) => [a.outcome, a.detail])).toStrictEqual([['error', { error: 'not_found' }]]);
    const [rule] = await asUser(mine, async (ctx) => listRules(ctx));
    expect([rule?.active, rule?.undoneAt]).toStrictEqual([true, null]);
    await expect(asUser(theirs, async (ctx) => listRules(ctx))).resolves.toStrictEqual([]);
  });
});
