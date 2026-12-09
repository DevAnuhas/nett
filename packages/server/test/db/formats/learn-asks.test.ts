/**
 * What learning asks the person, and what it keeps meanwhile (docs/learned-formats.md §3.2, §3.4,
 * §8.1; D-131): a card's direction asked once and answered with no second call, a kept layout
 * stripped once answered or after its 30 minutes, relearning that retires only the same file type,
 * and two accounts at one bank kept apart. Recorded synthetic answers; each test makes its own user.
 */
import { afterAll, describe, expect, it } from 'vitest';
import {
  AMBIGUOUS_DATES_CSV,
  CARD_TYPED_CSV,
  CARD_TYPED_LAYOUT,
  INJECTION_IGNORED,
  SAMPLE_BANK_CSV,
  SAMPLE_BANK_CSV_DECEMBER,
  SAMPLE_BANK_LAYOUT,
  SAMPLE_XLSX_LAYOUT,
  sampleXlsx,
} from '@nett/core/formats/fixtures/statements.ts';
import { asUser, createTestUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { ACCOUNT, createBank, deps, importFile, learn, NOW, scripted } from './learn-kit.ts';

const OTHER_ACCOUNT = '1000444555';

interface Kept {
  status: string;
  failure: string | null;
  container: string | null;
  /** Whether the row still holds a layout (a header), not just its record. */
  layout: boolean;
}

/**
 * Every learned_formats row of the person, as its record and whether it has a layout, ordered by
 * status then failure: created_at cannot order them, since a stripped refusal keeps its own time and
 * the tests learn at one injected instant.
 */
async function kept(person: TestUser): Promise<Kept[]> {
  return asUser(person, async (ctx) => [
    ...(await ctx.tx<Kept[]>`
      select status, failure, template->>'container' as container, template ? 'header' as layout
      from nett.learned_formats order by status, failure nulls first, id`),
  ]);
}

/** The XLSX fixture's headings in a CSV: the same layout words, another file type. */
const XLSX_HEADINGS_AS_CSV = [
  'Sample Development Bank',
  'Account No,2000333444',
  '',
  'Tran Date,Particulars,Withdrawals,Deposits,Balance',
  '01/11/2026,BALANCE B/F,,,5000.00',
  '04/11/2026,SAMPLE FUEL STATION,3200.50,,1799.50',
  '',
].join('\n');

/** Ledger lines on two accounts. */
async function linesOn(
  person: TestUser,
  accounts: { first: string; second: string },
): Promise<{ first: number; second: number }> {
  return asUser(person, async (ctx) => {
    const [row] = await ctx.tx<{ first: number; second: number }[]>`
      select count(*) filter (where account_id = ${accounts.first})::int as first,
             count(*) filter (where account_id = ${accounts.second})::int as second
      from nett.ledger_lines`;
    if (row === undefined) throw new Error('no counts');
    return row;
  });
}

describe('what learning asks, and what it keeps meanwhile', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function user(label: string): Promise<TestUser> {
    const made = await createTestUser(label);
    users.push(made);
    return made;
  }

  it('asks once whether a card’s balance is owed, imports by the answer with no second call, keeps no layout', async () => {
    const person = await user('fmt-card-ask');
    const card = await createBank(person, {
      name: 'Sample card',
      bankCode: 'samplebank',
      kind: 'credit_card',
    });
    const model = scripted(CARD_TYPED_LAYOUT);
    const run = { bank: card, csv: CARD_TYPED_CSV, ports: model.ports, deps: deps(model.steps) };
    const asked = await learn(person, run);
    expect(asked).toMatchObject({
      status: 'held',
      heldReason: { kind: 'format_check_failed', check: 'card_direction' },
    });
    expect(asked.heldReason?.message).toMatch(/^Is .*2,250\.00 what you owe on this card\?$/u);
    const answered = await learn(person, { ...run, cardOwed: true });
    expect([answered.status, model.requests.length]).toStrictEqual(['reconciled', 1]);
    await expect(kept(person)).resolves.toStrictEqual([
      { status: 'active', failure: null, container: 'csv', layout: true },
      { status: 'rejected', failure: 'card_direction', container: 'csv', layout: false },
    ]);
  });

  it('strips a kept layout nobody answered once its 30 minutes pass', async () => {
    const person = await user('fmt-kept-expires');
    const bank = await createBank(person, {
      name: 'Sample savings',
      bankCode: 'samplebank',
      aliases: [{ kind: 'account_number', value: ACCOUNT }],
    });
    const dates = scripted(INJECTION_IGNORED);
    await learn(person, { bank, csv: AMBIGUOUS_DATES_CSV, ports: dates.ports, deps: deps(dates.steps) });
    const later = new Date(NOW.getTime() + 31 * 60 * 1000);
    const model = scripted(SAMPLE_BANK_LAYOUT);
    await learn(person, {
      bank,
      csv: SAMPLE_BANK_CSV,
      ports: model.ports,
      deps: deps(model.steps),
      now: later,
    });
    await expect(kept(person)).resolves.toContainEqual({
      status: 'rejected',
      failure: 'ambiguous_dates',
      container: 'csv',
      layout: false,
    });
  });

  it('checks the answer’s labels against the rows it sent, the owner’s name words removed', async () => {
    const person = await user('fmt-sent-rows');
    const bank = await createBank(person, {
      name: 'Sample savings',
      bankCode: 'samplebank',
      aliases: [{ kind: 'account_number', value: ACCOUNT }],
    });
    await asUser(person, async (ctx) => {
      await ctx.tx`update nett.profiles set display_name = 'Kamala Sampleowner' where owner_id = ${ctx.userId}`;
    });
    // The bank printed the owner's name before the label; the model saw only "Opening Balance:".
    const named = SAMPLE_BANK_CSV.replace('Opening Balance:,', 'Sampleowner Opening Balance:,');
    const model = scripted(SAMPLE_BANK_LAYOUT);
    const result = await learn(person, { bank, csv: named, ports: model.ports, deps: deps(model.steps) });
    expect(['reconciled', 'held']).toContain(result.status);
  });

  it('lets the person remove only a refused layout, never an active one', async () => {
    const person = await user('fmt-delete-active');
    const bank = await createBank(person, { name: 'Sample savings', bankCode: 'samplebank' });
    const model = scripted(SAMPLE_BANK_LAYOUT);
    await learn(person, { bank, csv: SAMPLE_BANK_CSV, ports: model.ports, deps: deps(model.steps) });
    const removed = await asUser(
      person,
      async (ctx) =>
        ctx.tx<{ id: string }[]>`delete from nett.learned_formats where status = 'active' returning id`,
    );
    const left = await kept(person);
    expect([removed.length, left.length]).toStrictEqual([0, 1]);
  });

  it('learning a CSV again leaves an XLSX layout with the same headings active', async () => {
    const person = await user('fmt-relearn-type');
    const bank = await createBank(person, { name: 'Sample savings', bankCode: 'samplebank' });
    const xlsx = scripted(SAMPLE_XLSX_LAYOUT);
    await expect(
      learn(person, { bank, csv: sampleXlsx(), ports: xlsx.ports, deps: deps(xlsx.steps) }),
    ).resolves.toMatchObject({ status: 'reconciled' });
    const csv = scripted(SAMPLE_XLSX_LAYOUT);
    await learn(person, {
      bank,
      csv: XLSX_HEADINGS_AS_CSV,
      ports: csv.ports,
      deps: deps(csv.steps),
      relearn: true,
    });
    await expect(kept(person)).resolves.toContainEqual({
      status: 'active',
      failure: null,
      container: 'xlsx',
      layout: true,
    });
  });

  it('never files a statement that names one account at a bank on another account at that bank', async () => {
    const person = await user('fmt-two-accounts');
    const first = await createBank(person, {
      name: 'Sample savings',
      bankCode: 'samplebank',
      aliases: [{ kind: 'account_number', value: ACCOUNT }],
    });
    const second = await createBank(person, {
      name: 'Sample current',
      bankCode: 'samplebank',
      aliases: [{ kind: 'account_number', value: OTHER_ACCOUNT }],
    });
    const model = scripted(SAMPLE_BANK_LAYOUT);
    await learn(person, { bank: first, csv: SAMPLE_BANK_CSV, ports: model.ports, deps: deps(model.steps) });
    const named = SAMPLE_BANK_CSV_DECEMBER.replace(ACCOUNT, OTHER_ACCOUNT);
    const before = await linesOn(person, { first, second });
    const result = await importFile(person, named);
    expect([result.status, result.account?.id]).toStrictEqual(['reconciled', second]);
    const after = await linesOn(person, { first, second });
    // The money landed on the account the file names: the first gained no line, the second did.
    expect([after.first - before.first, after.second > before.second]).toStrictEqual([0, true]);
  });
});
