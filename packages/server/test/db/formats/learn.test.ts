/**
 * Learning a statement layout against Postgres (docs/learned-formats.md, D-131), with recorded
 * synthetic model answers (core formats/fixtures). The gate and the spend reservation are seams
 * (learn-kit.ts): only gate.test.ts changes Nett's global AI state. Each test makes its own user.
 */
import { afterAll, describe, expect, it } from 'vitest';
import {
  INJECTION_CSV,
  INJECTION_OBEYED,
  SAMPLE_BANK_CSV,
  SAMPLE_BANK_CSV_DECEMBER,
  INJECTION_IGNORED,
  SAMPLE_BANK_LAYOUT,
  SAMPLE_BANK_LAYOUT_SWAPPED,
  SAMPLE_XLSX_LAYOUT,
  SIGNED_NEWEST_FIRST_CSV,
  SIGNED_NEWEST_FIRST_LAYOUT,
  sampleXlsx,
} from '@nett/core/formats/fixtures/statements.ts';
import { writeComBankCsv } from '@nett/core/parsers/banks/combank/fixtures/statement.ts';
import { NettError } from '../../../src/errors.ts';
import { asUser, createTestUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import {
  ACCOUNT,
  aiUnavailable,
  counts,
  createBank,
  deps,
  importFile,
  keptTemplates,
  learn,
  NOW,
  offerFor,
  onlyRequest,
  realGateDeps,
  scripted,
  scriptedCost,
  UNSUPPORTED_MESSAGE,
} from './learn-kit.ts';

describe('learnStatementFormat', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function setup(label: string): Promise<{ user: TestUser; bank: string }> {
    const user = await createTestUser(label);
    users.push(user);
    const bank = await createBank(user, {
      name: 'Sample savings',
      bankCode: 'samplebank',
      aliases: [{ kind: 'account_number', value: ACCOUNT }],
    });
    return { user, bank };
  }

  it('learns a layout once, imports it to the cent, and reads the next month without the model', async () => {
    const { user, bank } = await setup('fmt-learn');
    const model = scripted(SAMPLE_BANK_LAYOUT);
    const result = await learn(user, {
      bank,
      csv: SAMPLE_BANK_CSV,
      ports: model.ports,
      deps: deps(model.steps),
    });
    expect(result).toMatchObject({
      status: 'reconciled',
      format: 'learned-csv-v1',
      closing: { minor: 16_370_000 },
    });
    expect(model.steps).toStrictEqual(['reserve', 'call']);
    await expect(importFile(user, SAMPLE_BANK_CSV_DECEMBER)).resolves.toMatchObject({
      status: 'reconciled',
      closing: { minor: 16_125_000 },
    });
    expect(model.requests).toHaveLength(1);
  });

  it('sends only the masked sample: no digit, no account number, no file name', async () => {
    const { user, bank } = await setup('fmt-sent');
    const model = scripted(SAMPLE_BANK_LAYOUT);
    await learn(user, { bank, csv: SAMPLE_BANK_CSV, ports: model.ports, deps: deps(model.steps) });
    const request = onlyRequest(model);
    expect(Object.keys(request).toSorted()).toStrictEqual(['container', 'rows']);
    expect(JSON.stringify(request)).not.toMatch(/\d/u);
    expect(request.rows[6]?.slice(0, 6)).toStrictEqual([
      'Date',
      'Value Date',
      'Narration',
      'Debit',
      'Credit',
      'Balance',
    ]);
  });

  it('settles the call it reserved: one format row, ok, priced', async () => {
    const { user, bank } = await setup('fmt-settle');
    const model = scripted(SAMPLE_BANK_LAYOUT);
    await learn(user, { bank, csv: SAMPLE_BANK_CSV, ports: model.ports, deps: deps(model.steps) });
    const calls = await asUser(
      user,
      async (ctx) =>
        ctx.tx<{ outcome: string; error_code: string | null; cost: number; prompt: string }[]>`
        select outcome, error_code, cost_micro_usd::int as cost, prompt_version as prompt
        from nett.ai_calls where kind = 'statement_format'`,
    );
    expect([...calls]).toStrictEqual([
      { outcome: 'ok', error_code: null, cost: scriptedCost(), prompt: 'format-1' },
    ]);
  });

  it('refuses a mis-signing answer: held with the row and difference, nothing in the ledger', async () => {
    const { user, bank } = await setup('fmt-swapped');
    const model = scripted(SAMPLE_BANK_LAYOUT_SWAPPED);
    const result = await learn(user, {
      bank,
      csv: SAMPLE_BANK_CSV,
      ports: model.ports,
      deps: deps(model.steps),
    });
    expect(result).toMatchObject({
      status: 'held',
      heldReason: { kind: 'format_check_failed', check: 'balance_chain', line: 9 },
      selfCheck: { ok: false, failure: { kind: 'row_balance', seq: 0, difference: { minor: -250_000 } } },
    });
    await expect(counts(user)).resolves.toStrictEqual({
      calls: 1,
      transactions: 0,
      rows: 0,
      active: 0,
      rejected: 1,
    });
  });

  it('refuses a mirrored answer on a bank account: held, nothing in the ledger', async () => {
    const { user, bank } = await setup('fmt-mirror');
    const model = scripted({ ...INJECTION_OBEYED, balance_is_owed: true });
    const result = await learn(user, {
      bank,
      csv: INJECTION_CSV,
      ports: model.ports,
      deps: deps(model.steps),
    });
    expect(result).toMatchObject({
      status: 'held',
      heldReason: { kind: 'format_check_failed', check: 'orientation' },
    });
    await expect(counts(user)).resolves.toMatchObject({ transactions: 0, rows: 0, active: 0, rejected: 1 });
  });

  it('keeps no heading, label or column of a refused layout', async () => {
    const { user, bank } = await setup('fmt-rejected-kept');
    const model = scripted(SAMPLE_BANK_LAYOUT_SWAPPED);
    await learn(user, { bank, csv: SAMPLE_BANK_CSV, ports: model.ports, deps: deps(model.steps) });
    await expect(keptTemplates(user)).resolves.toStrictEqual([
      { status: 'rejected', failure: 'balance_chain', template: { schema: 1, container: 'csv' } },
    ]);
  });

  it('asks day first or month first, then reads the file by the answer without calling the model again', async () => {
    const { user, bank } = await setup('fmt-dates');
    const ambiguous = [
      'Account Number:,1000222333',
      'Opening Balance:,"10.00"',
      'Date,Narration,Debit,Credit,Balance',
      '01/11/2026,SAMPLE A,1.00,,9.00',
      '01/12/2026,SAMPLE B,1.00,,8.00',
      'Closing Balance:,"8.00"',
    ].join('\n');
    const model = scripted(INJECTION_IGNORED);
    await expect(
      learn(user, { bank, csv: ambiguous, ports: model.ports, deps: deps(model.steps) }),
    ).resolves.toMatchObject({
      status: 'held',
      heldReason: { kind: 'format_check_failed', check: 'ambiguous_dates' },
    });
    const answered = await learn(user, {
      bank,
      csv: ambiguous,
      ports: model.ports,
      deps: deps(model.steps),
      dateOrder: 'day_first',
    });
    expect(answered).toMatchObject({
      status: 'reconciled',
      periodStart: '2026-11-01',
      periodEnd: '2026-12-01',
    });
    expect(model.requests).toHaveLength(1);
  });

  it('never routes a file that names no account to the account its layout was learned for', async () => {
    const { user, bank } = await setup('fmt-no-account');
    const model = scripted(SIGNED_NEWEST_FIRST_LAYOUT);
    await expect(
      learn(user, { bank, csv: SIGNED_NEWEST_FIRST_CSV, ports: model.ports, deps: deps(model.steps) }),
    ).resolves.toMatchObject({
      status: 'reconciled',
    });
    const later = SIGNED_NEWEST_FIRST_CSV.replace(
      'Balance (LKR)\n',
      'Balance (LKR)\n20-Nov-2026;POS SAMPLE SHOP;-500.00;47,000.00\n',
    );
    await expect(importFile(user, later)).resolves.toMatchObject({
      status: 'held',
      account: null,
      heldReason: { kind: 'account_not_named' },
    });
    await expect(importFile(user, later, bank)).resolves.toMatchObject({ status: 'reconciled' });
  });

  it('files a later statement under the account’s bank, also after the bank is changed', async () => {
    const { user, bank } = await setup('fmt-bank-follows');
    const model = scripted(SAMPLE_BANK_LAYOUT);
    await learn(user, { bank, csv: SAMPLE_BANK_CSV, ports: model.ports, deps: deps(model.steps) });
    await asUser(user, async (ctx) => ctx.tx`update nett.accounts set bank_code = 'boc' where id = ${bank}`);
    await expect(importFile(user, SAMPLE_BANK_CSV_DECEMBER)).resolves.toMatchObject({
      status: 'reconciled',
      bankCode: 'boc',
    });
  });

  it('refuses the answer of a model that obeyed an instruction in a cell: nothing is written', async () => {
    const { user, bank } = await setup('fmt-injected');
    const model = scripted(INJECTION_OBEYED);
    const result = await learn(user, {
      bank,
      csv: INJECTION_CSV,
      ports: model.ports,
      deps: deps(model.steps),
    });
    expect(result).toMatchObject({ status: 'held', heldReason: { kind: 'format_check_failed' } });
    await expect(counts(user)).resolves.toMatchObject({ transactions: 0, rows: 0, active: 0 });
  });

  it('holds a later file the saved template reads but that does not add up, without the model', async () => {
    const { user, bank } = await setup('fmt-later-held');
    const model = scripted(SAMPLE_BANK_LAYOUT);
    await learn(user, { bank, csv: SAMPLE_BANK_CSV, ports: model.ports, deps: deps(model.steps) });
    const broken = SAMPLE_BANK_CSV_DECEMBER.replace(
      'Closing Balance:,"161,250.00"',
      'Closing Balance:,"161,000.00"',
    );
    await expect(importFile(user, broken)).resolves.toMatchObject({
      status: 'held',
      heldReason: { kind: 'format_check_failed', check: 'closing' },
    });
    expect(model.requests).toHaveLength(1);
  });

  it('with the switch off: no request, no call, no row, and an unknown file fails as today', async () => {
    const { user, bank } = await setup('fmt-off');
    const model = scripted(SAMPLE_BANK_LAYOUT);
    const off = deps(model.steps, { on: () => false });
    await expect(
      learn(user, { bank, csv: SAMPLE_BANK_CSV, ports: model.ports, deps: off }),
    ).rejects.toMatchObject({
      code: 'ai_unavailable',
      detail: { reason: 'off' },
    });
    expect(model.steps).toStrictEqual([]);
    await expect(importFile(user, SAMPLE_BANK_CSV)).resolves.toMatchObject({
      status: 'failed',
      heldReason: { kind: 'unsupported', message: UNSUPPORTED_MESSAGE },
    });
    await expect(counts(user)).resolves.toMatchObject({ calls: 0, active: 0 });
  });

  it('without consent the real gate refuses before anything is sent or reserved', async () => {
    const { user, bank } = await setup('fmt-consent');
    const model = scripted(SAMPLE_BANK_LAYOUT);
    const run = learn(user, {
      bank,
      csv: SAMPLE_BANK_CSV,
      ports: model.ports,
      deps: realGateDeps(model.steps),
    });
    await expect(run).rejects.toMatchObject({ code: 'ai_unavailable', detail: { reason: 'off' } });
    expect(model.steps).toStrictEqual([]);
    await expect(counts(user)).resolves.toMatchObject({ calls: 0 });
  });

  it.each(['cap', 'off'] as const)(
    'at the cap or latched (%s): refused, nothing sent, the reservation rolled back',
    async (reason) => {
      const { user, bank } = await setup(`fmt-${reason}`);
      const model = scripted(SAMPLE_BANK_LAYOUT);
      const capped = deps(model.steps, {
        reserveBudget: async () => {
          model.steps.push('reserve');
          return reason;
        },
      });
      const run = learn(user, { bank, csv: SAMPLE_BANK_CSV, ports: model.ports, deps: capped });
      await expect(run).rejects.toMatchObject({ code: 'ai_unavailable', detail: { reason } });
      expect(model.steps).toStrictEqual(['reserve']);
      await expect(counts(user)).resolves.toMatchObject({ calls: 0 });
    },
  );

  it('a failing model: the call is settled as a timeout, and nothing else is written', async () => {
    const { user, bank } = await setup('fmt-timeout');
    const model = scripted(aiUnavailable('timeout'));
    const run = learn(user, { bank, csv: SAMPLE_BANK_CSV, ports: model.ports, deps: deps(model.steps) });
    await expect(run).rejects.toMatchObject({ code: 'ai_unavailable', detail: { reason: 'timeout' } });
    const calls = await asUser(
      user,
      async (ctx) =>
        ctx.tx<{ outcome: string }[]>`select outcome from nett.ai_calls where kind = 'statement_format'`,
    );
    expect([...calls]).toStrictEqual([{ outcome: 'timeout' }]);
    await expect(counts(user)).resolves.toMatchObject({ transactions: 0, active: 0, rejected: 0 });
  });

  it('refuses past the day’s learning rate, before any call', async () => {
    const { user, bank } = await setup('fmt-rate');
    await asUser(user, async (ctx) => {
      const earlier = Array.from({ length: 10 }, (_, i) => ({
        kind: 'statement_format',
        model: 'gpt-6-luna',
        prompt_version: 'format-1',
        price_version: 'sample-1',
        started_at: new Date(NOW.getTime() - (i + 1) * 60_000),
        latency_ms: 1,
        outcome: 'ok',
      }));
      await ctx.tx`insert into nett.ai_calls ${ctx.tx(earlier)}`;
    });
    const model = scripted(SAMPLE_BANK_LAYOUT);
    const error: unknown = await learn(user, {
      bank,
      csv: SAMPLE_BANK_CSV,
      ports: model.ports,
      deps: deps(model.steps),
    }).catch((error_: unknown) => error_);
    expect(error).toBeInstanceOf(NettError);
    expect(error).toMatchObject({ code: 'rate_limited' });
    expect(model.steps).toStrictEqual([]);
  });

  it('imports a file a plug-in reads without calling the model (the fast paths stay)', async () => {
    const { user } = await setup('fmt-fast');
    const combank = await createBank(user, {
      name: 'Sample ComBank',
      bankCode: 'combank',
      aliases: [{ kind: 'account_number', value: '8000000001' }],
    });
    const { text: csv } = writeComBankCsv({
      accountNumber: '8000000001',
      currency: 'LKR',
      opening: 1_200_000,
      rows: [
        {
          txnDate: '2026-11-03',
          valueDate: '2026-11-03',
          description: 'PURCHASE SAMPLE SHOP',
          amount: -100_000,
        },
      ],
    });
    const model = scripted(SAMPLE_BANK_LAYOUT);
    const result = await learn(user, { bank: combank, csv, ports: model.ports, deps: deps(model.steps) });
    expect(result.format).toBe('combank-csv-v1');
    expect(model.steps).toStrictEqual([]);
  });

  it('learns a layout again only when asked, retiring the old template', async () => {
    const { user, bank } = await setup('fmt-relearn');
    const first = scripted(SAMPLE_BANK_LAYOUT);
    await learn(user, { bank, csv: SAMPLE_BANK_CSV, ports: first.ports, deps: deps(first.steps) });
    const again = scripted(SAMPLE_BANK_LAYOUT);
    // Without relearn, a file the saved template reads is imported (here: a duplicate) with no call.
    await learn(user, { bank, csv: SAMPLE_BANK_CSV, ports: again.ports, deps: deps(again.steps) });
    expect(again.steps).toStrictEqual([]);
    await learn(user, {
      bank,
      csv: SAMPLE_BANK_CSV,
      ports: again.ports,
      deps: deps(again.steps),
      relearn: true,
    });
    expect(again.steps).toStrictEqual(['reserve', 'call']);
    const statuses = await asUser(
      user,
      async (ctx) => ctx.tx<{ status: string }[]>`select status from nett.learned_formats`,
    );
    expect(statuses.map((s) => s.status).toSorted()).toStrictEqual(['active', 'retired']);
  });
});

describe('learnOffer', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  it('offers to learn again a layout whose saved template now fails a check', async () => {
    const user = await createTestUser('fmt-offer-again');
    users.push(user);
    const bank = await createBank(user, {
      name: 'Sample savings',
      bankCode: 'samplebank',
      aliases: [{ kind: 'account_number', value: ACCOUNT }],
    });
    const model = scripted(SAMPLE_BANK_LAYOUT);
    await learn(user, { bank, csv: SAMPLE_BANK_CSV, ports: model.ports, deps: deps(model.steps) });
    const broken = SAMPLE_BANK_CSV_DECEMBER.replace(
      'Closing Balance:,"161,250.00"',
      'Closing Balance:,"161,000.00"',
    );
    await expect(offerFor(user, broken, model.ports)).resolves.toStrictEqual({
      accounts: [{ id: bank, name: 'Sample savings' }],
      relearn: true,
    });
  });

  it('offers to learn a CSV even when the same headings were learned from an XLSX', async () => {
    const user = await createTestUser('fmt-offer-type');
    users.push(user);
    const bank = await createBank(user, {
      name: 'Sample development',
      bankCode: 'samplebank',
      aliases: [{ kind: 'account_number', value: '2000333444' }],
    });
    const model = scripted(SAMPLE_XLSX_LAYOUT);
    await expect(
      learn(user, { bank, csv: sampleXlsx(), ports: model.ports, deps: deps(model.steps) }),
    ).resolves.toMatchObject({
      status: 'reconciled',
      format: 'learned-xlsx-v1',
    });
    const csv = [
      'Sample Development Bank',
      'Account No,2000333444',
      'Tran Date,Particulars,Withdrawals,Deposits,Balance',
      '04/11/2026,SAMPLE FUEL STATION,3200.50,,1799.50',
    ].join('\n');
    await expect(offerFor(user, csv, model.ports)).resolves.toMatchObject({ relearn: false });
    await expect(importFile(user, csv)).resolves.toMatchObject({
      status: 'failed',
      heldReason: { kind: 'unsupported' },
    });
  });

  it('offers the person’s statement accounts for a file nothing reads, and nothing once it is learned', async () => {
    const user = await createTestUser('fmt-offer');
    users.push(user);
    const bank = await createBank(user, {
      name: 'Sample savings',
      bankCode: 'samplebank',
      aliases: [{ kind: 'account_number', value: ACCOUNT }],
    });
    const model = scripted(SAMPLE_BANK_LAYOUT);
    await expect(offerFor(user, SAMPLE_BANK_CSV, model.ports)).resolves.toStrictEqual({
      accounts: [{ id: bank, name: 'Sample savings' }],
      relearn: false,
    });
    await learn(user, { bank, csv: SAMPLE_BANK_CSV, ports: model.ports, deps: deps(model.steps) });
    await expect(offerFor(user, SAMPLE_BANK_CSV_DECEMBER, model.ports)).resolves.toBeNull();
  });

  it('offers nothing without a learning port, for a plug-in’s file, or for a file that is not a table', async () => {
    const user = await createTestUser('fmt-no-offer');
    users.push(user);
    const model = scripted(SAMPLE_BANK_LAYOUT);
    const { text: combank } = writeComBankCsv({
      accountNumber: '8000000001',
      currency: 'LKR',
      opening: 0,
      rows: [],
    });
    await expect(offerFor(user, SAMPLE_BANK_CSV, { model: model.ports.model })).resolves.toBeNull();
    await expect(offerFor(user, combank, model.ports)).resolves.toBeNull();
    await expect(offerFor(user, '', model.ports)).resolves.toBeNull();
  });
});

describe('learned_formats under RLS', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  it('shows a person only their own templates, and lets nobody change or add another’s', async () => {
    const alice = await createTestUser('fmt-rls-a');
    const bob = await createTestUser('fmt-rls-b');
    users.push(alice, bob);
    const bank = await createBank(alice, {
      name: 'Sample savings',
      bankCode: 'samplebank',
      aliases: [{ kind: 'account_number', value: ACCOUNT }],
    });
    const model = scripted(SAMPLE_BANK_LAYOUT);
    await learn(alice, { bank, csv: SAMPLE_BANK_CSV, ports: model.ports, deps: deps(model.steps) });
    const seen = await asUser(
      bob,
      async (ctx) => ctx.tx<{ id: string }[]>`select id from nett.learned_formats`,
    );
    expect([...seen]).toStrictEqual([]);
    const changed = await asUser(
      bob,
      async (ctx) =>
        ctx.tx`update nett.learned_formats set status = 'retired', retired_at = now()
               where owner_id = ${alice.userId} returning 1`,
    );
    expect(changed).toHaveLength(0);
    await expect(
      asUser(
        bob,
        async (ctx) =>
          ctx.tx`insert into nett.learned_formats (owner_id, kind, layout_key, bank_code, template, template_schema,
                   status, prompt_version)
                 values (${alice.userId}, 'statement', ${'a'.repeat(64)}, 'samplebank', '{}', 1, 'active', 'format-1')`,
      ),
    ).rejects.toThrow(/row-level security/u);
  });
});
