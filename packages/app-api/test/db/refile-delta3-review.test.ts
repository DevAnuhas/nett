/**
 * Review-21: refile's rule ranking and the body id pass after review-20 (92a3928..311190e). Each
 * test seeds its own light user; every spend is a Cash spend without a merchant, so the rule a
 * refile derives is `Description contains "<PATTERN>" on Cash` (core deriveRule).
 *
 * - Ranking: `reusableRule` reuses the identical rule only while it is the top-ranked match, else it
 *   saves a new one "so the owner's latest choice wins". That holds when the rule above it is only
 *   newer (same specificity), but not when it is MORE specific than the draft (core compareRules:
 *   place-scoped, then equals / starts_with / contains, then longer pattern, then newest): the new
 *   rule is saved (`created: true`, "-> Groceries") and still loses, so the next payment goes where
 *   the more specific rule sends it. With an identical rule already there, a twin is saved too.
 * - Bodies: `lowerCaseIds` recurses once per nesting level, so a deeply nested body (legal JSON,
 *   well under the 64 KB limit) overflows the stack: a 500 `internal` instead of a 4xx.
 * The two ranking repros failed until the refile follow-up's fix (the reviewer's recommendation:
 * save the new rule with the top-ranked rule's match plus the new action). With it, repro 1's rule
 * is the more specific rule's match (starts with) filing under Groceries, so its summary says so.
 * - Guards (pass): a newer amount-bounded rule and a global rule are handled right, Undo restores
 *   the order, and the remaining body routes take upper-case ids.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { classify } from '@nett/core/rules/index.ts';
import { ruleFromRow } from '@nett/server/engine/context.ts';
import type { RuleDbRow } from '@nett/server/engine/context.ts';
import { loadBytes } from '../../../../scripts/lib/scenarios/load.ts';
import { deleteTestUsers, testSql } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { appApi, errorCode, field, text, tickingClock } from './kit.ts';
import type { Api, Reply } from './kit.ts';
import { API_START, seedLightUser } from './seed.ts';
import type { Seeded } from './seed.ts';

interface Setup {
  seeded: Seeded;
  api: Api;
}

interface RuleShape {
  accountId: string | null;
  matchOp: 'equals' | 'starts_with' | 'contains';
  pattern: string;
  amountMaxMinor?: number;
  categoryId: string;
  createdAt: string;
}

const SPEND_MINOR = 90_000;

function ref(s: Setup, name: string): string {
  const value = s.seeded.refs[name];
  if (value === undefined) throw new Error(`no ref ${name}`);
  return value;
}

async function placeNamed(user: TestUser, name: string): Promise<string> {
  const [row] = await testSql()<{ id: string }[]>`
    select id from nett.accounts where owner_id = ${user.userId} and name = ${name}`;
  if (row === undefined) throw new Error(`no place ${name}`);
  return row.id;
}

async function addSpend(s: Setup, description: string, categoryId: string): Promise<string> {
  const added = await s.api.call(s.seeded.user, 'POST', '/v1/transactions', {
    body: { amount: { minor: SPEND_MINOR, currency: 'LKR' }, direction: 'out', description, categoryId },
  });
  if (added.status !== 200) throw new Error(`setup: add failed (${added.status})`);
  return text(added, 'id');
}

async function refile(s: Setup, transactionId: string, categoryId: string): Promise<Reply> {
  return s.api.call(s.seeded.user, 'POST', `/v1/transactions/${transactionId}/refile`, {
    body: { categoryId },
  });
}

/** A description rule on money out, as the web's Rules page or an earlier answer saves one. */
async function insertRule(s: Setup, rule: RuleShape): Promise<string> {
  const [row] = await testSql()<{ id: string }[]>`
    insert into nett.rules (owner_id, account_id, match_field, match_op, pattern, direction,
                            amount_max_minor, action, created_via, created_at)
    values (${s.seeded.user.userId}, ${rule.accountId}, 'description', ${rule.matchOp}, ${rule.pattern},
            'debit', ${rule.amountMaxMinor ?? null},
            ${testSql().json({ type: 'categorize', categoryId: rule.categoryId })}, 'manual', ${rule.createdAt})
    returning id`;
  if (row === undefined) throw new Error('setup: rule not saved');
  return row.id;
}

/** The category the active rules file a new Cash spend with this description under (ingest's classify). */
async function nextPaymentFiledUnder(s: Setup, description: string): Promise<string> {
  const rows = await testSql()<RuleDbRow[]>`
    select id, account_id, match_field, match_op, pattern, direction, amount_min_minor, amount_max_minor,
           action, active, created_at
    from nett.rules where owner_id = ${s.seeded.user.userId} and active`;
  const result = classify(
    {
      accountId: ref(s, 'account:cash'),
      direction: 'debit',
      amountMinor: SPEND_MINOR,
      merchant: null,
      description,
    },
    { rules: rows.map((r) => ruleFromRow(r)), templates: [], history: new Map(), placeCurrencies: new Map() },
  );
  const categoryId =
    result.source === 'rule' && result.action.type === 'categorize' ? result.action.categoryId : null;
  const [row] = await testSql()<{ name: string }[]>`select name from nett.accounts where id = ${categoryId}`;
  return row?.name ?? 'no rule';
}

/** Active rules exactly like the one a refile to `categoryId` derives for `pattern` on Cash. */
async function draftTwins(s: Setup, pattern: string, categoryId: string): Promise<number> {
  const [row] = await testSql()<{ n: number }[]>`
    select count(*)::int as n from nett.rules
    where owner_id = ${s.seeded.user.userId} and active and account_id = ${ref(s, 'account:cash')}
      and match_field = 'description' and match_op = 'contains' and pattern = ${pattern}
      and direction = 'debit' and amount_min_minor is null and amount_max_minor is null
      and action = ${testSql().json({ type: 'categorize', categoryId })}::jsonb`;
  return row?.n ?? 0;
}

describe('review-21: refile ranking and body ids after the review-20 fixes', () => {
  const users: TestUser[] = [];

  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function setup(label: string): Promise<Setup> {
    const seeded = await seedLightUser(label);
    users.push(seeded.user);
    // Refile is switched off for the release; this spec runs it switched on.
    return { seeded, api: await appApi({ now: tickingClock(API_START), features: { refile: true } }) };
  }

  it('the rule a refile saves must file the next payment even when a more specific rule filed this one', async () => {
    const s = await setup('review21-more-specific');
    const groceries = ref(s, 'category:groceries');
    const household = await placeNamed(s.seeded.user, 'Household');
    const id = await addSpend(s, 'Sample bakery', ref(s, 'category:eating-out'));
    // The owner's older, more specific rule: starts_with outranks the draft's contains.
    await insertRule(s, {
      accountId: ref(s, 'account:cash'),
      matchOp: 'starts_with',
      pattern: 'SAMPLE BAKERY',
      categoryId: household,
      createdAt: '2026-10-01T09:00:00Z',
    });
    const done = await refile(s, id, groceries);
    // The app is told a Groceries rule was saved, with the match that outranks the Household one ...
    expect({ status: done.status, summary: field(done, 'rule', 'summary') }).toStrictEqual({
      status: 200,
      summary: 'Description starts with "SAMPLE BAKERY" on Cash -> Groceries',
    });
    // ... so the next Sample bakery payment must go to Groceries (it goes to Household).
    await expect(nextPaymentFiledUnder(s, 'Sample bakery')).resolves.toBe('Groceries');
  });

  it('a refile never saves a twin of an identical rule it cannot reuse', async () => {
    const s = await setup('review21-twin');
    const groceries = ref(s, 'category:groceries');
    const id = await addSpend(s, 'Sample deli', ref(s, 'category:eating-out'));
    // An identical Groceries rule (R1) and a more specific Household rule (R2) above it.
    await insertRule(s, {
      accountId: ref(s, 'account:cash'),
      matchOp: 'contains',
      pattern: 'SAMPLE DELI',
      categoryId: groceries,
      createdAt: '2026-09-01T09:00:00Z',
    });
    await insertRule(s, {
      accountId: ref(s, 'account:cash'),
      matchOp: 'equals',
      pattern: 'SAMPLE DELI',
      categoryId: await placeNamed(s.seeded.user, 'Household'),
      createdAt: '2026-10-01T09:00:00Z',
    });
    const done = await refile(s, id, groceries);
    expect({
      status: done.status,
      identicalActiveRules: await draftTwins(s, 'SAMPLE DELI', groceries),
    }).toStrictEqual({ status: 200, identicalActiveRules: 1 });
  });

  it('a newer amount-bounded rule above the identical one: a new rule wins, Undo restores (guard)', async () => {
    const s = await setup('review21-bounded');
    const groceries = ref(s, 'category:groceries');
    const id = await addSpend(s, 'Sample grocer', ref(s, 'category:eating-out'));
    const cash = ref(s, 'account:cash');
    await insertRule(s, {
      accountId: cash,
      matchOp: 'contains',
      pattern: 'SAMPLE GROCER',
      categoryId: groceries,
      createdAt: '2026-09-01T09:00:00Z',
    });
    await insertRule(s, {
      accountId: cash,
      matchOp: 'contains',
      pattern: 'SAMPLE GROCER',
      amountMaxMinor: 100_000,
      categoryId: await placeNamed(s.seeded.user, 'Household'),
      createdAt: '2026-10-01T09:00:00Z',
    });
    const done = await refile(s, id, groceries);
    const filedAfterRefile = await nextPaymentFiledUnder(s, 'Sample grocer');
    const undone = await s.api.call(s.seeded.user, 'POST', `/v1/rules/${text(done, 'rule', 'id')}/undo`);
    expect({
      created: field(done, 'rule', 'created'),
      filedAfterRefile,
      undo: undone.status,
      filedAfterUndo: await nextPaymentFiledUnder(s, 'Sample grocer'),
    }).toStrictEqual({
      created: true,
      filedAfterRefile: 'Groceries',
      undo: 200,
      filedAfterUndo: 'Household',
    });
  });

  it("a newer rule on any place ranks below this place's identical rule: it is reused (guard)", async () => {
    const s = await setup('review21-any-place');
    const groceries = ref(s, 'category:groceries');
    const id = await addSpend(s, 'Sample fruit', ref(s, 'category:eating-out'));
    const r1 = await insertRule(s, {
      accountId: ref(s, 'account:cash'),
      matchOp: 'contains',
      pattern: 'SAMPLE FRUIT',
      categoryId: groceries,
      createdAt: '2026-09-01T09:00:00Z',
    });
    await insertRule(s, {
      accountId: null,
      matchOp: 'contains',
      pattern: 'SAMPLE FRUIT',
      categoryId: await placeNamed(s.seeded.user, 'Household'),
      createdAt: '2026-10-01T09:00:00Z',
    });
    const done = await refile(s, id, groceries);
    expect({
      created: field(done, 'rule', 'created'),
      reusedR1: text(done, 'rule', 'id') === r1,
      next: await nextPaymentFiledUnder(s, 'Sample fruit'),
    }).toStrictEqual({ created: false, reusedR1: true, next: 'Groceries' });
  });

  it('a deeply nested body is refused as input, never a 500', async () => {
    const s = await setup('review21-deep-body');
    const depth = 30_000; // about 60 KB, under the 64 KB JSON limit
    const raw = `{"amount":{"minor":1200,"currency":"LKR"},"direction":"out","description":"Sample deep","extra":${'['.repeat(depth)}${']'.repeat(depth)}}`;
    const reply = await s.api.call(s.seeded.user, 'POST', '/v1/transactions', { raw });
    expect(`${reply.status} ${errorCode(reply)}`).not.toBe('500 internal');
  });

  it('the remaining body routes take upper-case ids (guard)', async () => {
    const s = await setup('review21-upper-rest');
    const up = (name: string): string => ref(s, name).toUpperCase();
    const id = await addSpend(s, 'Sample corner shop', ref(s, 'category:eating-out'));
    const statement = await loadBytes('two-bank-nov-2026', 'combank.csv');
    const replies = {
      edit: await s.api.call(s.seeded.user, 'PATCH', `/v1/transactions/${id.toUpperCase()}`, {
        body: { classify: { type: 'categorize', categoryId: up('category:groceries') }, saveAsRule: false },
      }),
      receiptNew: await s.api.call(s.seeded.user, 'POST', '/v1/receipts', {
        body: {
          mimeType: 'image/png',
          contentBase64: btoa(String.fromCodePoint(137, 80, 78, 71, 13, 10, 26, 10)),
          extracted: { total: { minor: 4500, currency: 'LKR' }, merchant: 'SAMPLE KIOSK' },
          accountId: up('account:cash'),
        },
      }),
      receiptAttach: await s.api.call(s.seeded.user, 'POST', '/v1/receipts', {
        body: {
          mimeType: 'image/png',
          contentBase64: btoa(String.fromCodePoint(137, 80, 78, 71, 13, 10, 26, 11)),
          transactionId: id.toUpperCase(),
        },
      }),
      importToPlace: await s.api.call(s.seeded.user, 'POST', '/v1/imports', {
        body: {
          fileName: 'combank-nov.csv',
          contentBase64: btoa(String.fromCodePoint(...statement)),
          accountId: up('account:combank'),
        },
      }),
      planCap: await s.api.call(s.seeded.user, 'POST', '/v1/plan', {
        body: { section: 'cap', categoryId: up('category:groceries'), capMinor: 100_000 },
      }),
      pushToken: await s.api.call(s.seeded.user, 'POST', '/v1/push-tokens', {
        body: { token: 'ab'.repeat(32), environment: 'development', deviceId: up('device:seed') },
      }),
    };
    expect(
      Object.fromEntries(Object.entries(replies).map(([k, r]) => [k, `${r.status} ${errorCode(r)}`])),
    ).toStrictEqual({
      edit: '200 ',
      receiptNew: '200 ',
      receiptAttach: '200 ',
      importToPlace: '200 ',
      planCap: '200 ',
      pushToken: '204 ',
    });
  });
});
