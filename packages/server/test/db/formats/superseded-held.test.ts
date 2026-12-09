/**
 * A held import that an "ask" step later reconciled is not shown again (D-131 learned formats): the
 * account a file doesn't name, dates that read two ways, learning a layout again. Each answer imports
 * the same file (the same original) again and reconciles it; statement_imports stays insert-only, so
 * the held row is kept, and every read for people shows the reconciled import instead. A held import
 * whose own file never reconciled keeps showing. Synthetic data only; each test makes its own user.
 */
import { afterAll, describe, expect, it } from 'vitest';
import {
  AMBIGUOUS_DATES_CSV,
  INJECTION_IGNORED,
  SAMPLE_BANK_CSV,
  SAMPLE_BANK_LAYOUT,
  SIGNED_NEWEST_FIRST_CSV,
  SIGNED_NEWEST_FIRST_LAYOUT,
} from '@nett/core/formats/fixtures/statements.ts';
import type { ImportResult } from '../../../src/contracts.ts';
import { getImport, getImportStatus } from '../../../src/imports.ts';
import { countStartOverThings } from '../../../src/workspace.ts';
import { writeComBankCsv } from '@nett/core/parsers/banks/combank/fixtures/statement.ts';
import { asUser, createTestUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { DECEMBER_ISO_DATES, signedLater } from './held-files.ts';
import { ACCOUNT, createBank, deps, importFile, learn, NOW, scripted } from './learn-kit.ts';

interface Shown {
  importId: string | null;
  status: ImportResult['status'];
}

function idOf(result: ImportResult): string {
  if (result.importId === null) throw new Error(`expected an import id, got ${result.status}`);
  return result.importId;
}

/** The imports the person's import status lists, newest first (the web's Recent imports, the app's list). */
async function shown(user: TestUser, limit = 50): Promise<Shown[]> {
  const view = await asUser(user, async (ctx) => getImportStatus(ctx, { limit }), {
    now: NOW,
    readOnly: true,
  });
  return view.imports.map((i) => ({ importId: i.importId, status: i.status }));
}

/** One import by id (the web's /import/<id>, the app's GET /v1/imports/:id). */
async function byId(user: TestUser, importId: string): Promise<ImportResult> {
  return asUser(user, async (ctx) => getImport(ctx, importId), { now: NOW, readOnly: true });
}

/** Every import row kept, oldest first: nothing is deleted or changed. */
async function stored(user: TestUser): Promise<Shown[]> {
  const rows = await asUser(
    user,
    async (ctx) =>
      ctx.tx<{ id: string; status: ImportResult['status'] }[]>`
        select id, status::text as status from nett.statement_imports order by created_at, id`,
    { readOnly: true },
  );
  return rows.map((r) => ({ importId: r.id, status: r.status }));
}

/** The signed layout learned for `bank`, from the file it was learned on (reconciled). */
async function learnSigned(user: TestUser, bank: string): Promise<ImportResult> {
  const model = scripted(SIGNED_NEWEST_FIRST_LAYOUT);
  const learned = await learn(user, {
    bank,
    csv: SIGNED_NEWEST_FIRST_CSV,
    ports: model.ports,
    deps: deps(model.steps),
  });
  if (learned.status !== 'reconciled') throw new Error(`learning the layout ended ${learned.status}`);
  return learned;
}

describe('a held import a later reconcile of the same file took over', () => {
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

  it('the account a file does not name: once imported again with the account, the hold is gone', async () => {
    const { user, bank } = await setup('sup-account');
    const learned = await learnSigned(user, bank);
    const later = signedLater('SHOP');
    const held = await importFile(user, later);
    const retried = await importFile(user, later, bank);
    expect([held, retried]).toMatchObject([
      { status: 'held', account: null, heldReason: { kind: 'account_not_named' } },
      { status: 'reconciled', account: { id: bank } },
    ]);

    const expected = [
      { importId: idOf(retried), status: 'reconciled' },
      { importId: idOf(learned), status: 'reconciled' },
    ];
    await expect(shown(user)).resolves.toStrictEqual(expected);
    // The hidden row takes no place in the limit: the two newest shown are both reconciled.
    await expect(shown(user, 2)).resolves.toStrictEqual(expected);
    // By id, the held import answers with the import that took it over.
    await expect(byId(user, idOf(held))).resolves.toStrictEqual(await byId(user, idOf(retried)));
    // Insert-only: the held row is still stored, unchanged.
    await expect(stored(user)).resolves.toStrictEqual([
      { importId: idOf(learned), status: 'reconciled' },
      { importId: idOf(held), status: 'held' },
      { importId: idOf(retried), status: 'reconciled' },
    ]);
  });

  it('hides every hold of the file before its reconcile, and each answers with that import', async () => {
    const { user, bank } = await setup('sup-twice');
    const learned = await learnSigned(user, bank);
    const later = signedLater('SHOP');
    const first = await importFile(user, later);
    const second = await importFile(user, later);
    const retried = await importFile(user, later, bank);
    expect([first.status, second.status, retried.status]).toStrictEqual(['held', 'held', 'reconciled']);

    await expect(shown(user)).resolves.toStrictEqual([
      { importId: idOf(retried), status: 'reconciled' },
      { importId: idOf(learned), status: 'reconciled' },
    ]);
    const reconciled = await byId(user, idOf(retried));
    await expect(byId(user, idOf(first))).resolves.toStrictEqual(reconciled);
    await expect(byId(user, idOf(second))).resolves.toStrictEqual(reconciled);
  });

  it('dates that read two ways: once the person answers day first, the hold is gone', async () => {
    const { user, bank } = await setup('sup-dates');
    const model = scripted(INJECTION_IGNORED);
    const held = await learn(user, {
      bank,
      csv: AMBIGUOUS_DATES_CSV,
      ports: model.ports,
      deps: deps(model.steps),
    });
    expect(held).toMatchObject({
      status: 'held',
      heldReason: { kind: 'format_check_failed', check: 'ambiguous_dates' },
    });
    const answered = await learn(user, {
      bank,
      csv: AMBIGUOUS_DATES_CSV,
      ports: model.ports,
      deps: deps(model.steps),
      dateOrder: 'day_first',
    });
    expect(answered.status).toBe('reconciled');

    await expect(shown(user)).resolves.toStrictEqual([{ importId: idOf(answered), status: 'reconciled' }]);
    await expect(byId(user, idOf(held))).resolves.toStrictEqual(await byId(user, idOf(answered)));
    await expect(stored(user)).resolves.toStrictEqual([
      { importId: idOf(held), status: 'held' },
      { importId: idOf(answered), status: 'reconciled' },
    ]);
  });

  it('a layout learned again: once the refused file is read by the new layout, the hold is gone', async () => {
    const { user, bank } = await setup('sup-relearn');
    const first = scripted(SAMPLE_BANK_LAYOUT);
    const november = await learn(user, {
      bank,
      csv: SAMPLE_BANK_CSV,
      ports: first.ports,
      deps: deps(first.steps),
    });
    const held = await importFile(user, DECEMBER_ISO_DATES);
    expect(held).toMatchObject({
      status: 'held',
      heldReason: { kind: 'format_check_failed', check: 'unread_row' },
    });
    const again = scripted(SAMPLE_BANK_LAYOUT);
    const relearned = await learn(user, {
      bank,
      csv: DECEMBER_ISO_DATES,
      ports: again.ports,
      deps: deps(again.steps),
      relearn: true,
    });
    expect(relearned).toMatchObject({ status: 'reconciled', closing: { minor: 16_125_000 } });
    expect(again.steps).toStrictEqual(['reserve', 'call']);

    await expect(shown(user)).resolves.toStrictEqual([
      { importId: idOf(relearned), status: 'reconciled' },
      { importId: idOf(november), status: 'reconciled' },
    ]);
    await expect(byId(user, idOf(held))).resolves.toStrictEqual(await byId(user, idOf(relearned)));
  });

  it('hides a plug-in bank’s hold too, learning off, and Start over counts the file once', async () => {
    const user = await createTestUser('held-plugin');
    users.push(user);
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
    await expect(importFile(user, csv)).resolves.toMatchObject({
      status: 'held',
      heldReason: { kind: 'unknown_account' },
    });
    await createBank(user, {
      name: 'Sample current',
      bankCode: 'combank',
      aliases: [{ kind: 'account_number', value: '8000000001' }],
    });
    const reconciled = await importFile(user, csv);
    expect(reconciled.status).toBe('reconciled');
    const counts = await asUser(user, async (ctx) => countStartOverThings(ctx));
    await expect(shown(user)).resolves.toStrictEqual([
      { importId: reconciled.importId, status: 'reconciled' },
    ]);
    expect(counts.statement).toBe(1);
  });

  it('keeps showing a held import whose own file never reconciled, in the list and by id', async () => {
    const { user, bank } = await setup('sup-kept');
    const learned = await learnSigned(user, bank);
    const later = signedLater('SHOP');
    const first = await importFile(user, later);
    // The same file held again: a later hold is not a reconcile.
    const second = await importFile(user, later);
    // Another file reconciles after both: it is not the held file.
    const other = await importFile(user, signedLater('CAFE'), bank);
    expect([first.status, second.status, other.status]).toStrictEqual(['held', 'held', 'reconciled']);

    await expect(shown(user)).resolves.toStrictEqual([
      { importId: idOf(other), status: 'reconciled' },
      { importId: idOf(second), status: 'held' },
      { importId: idOf(first), status: 'held' },
      { importId: idOf(learned), status: 'reconciled' },
    ]);
    await expect(byId(user, idOf(first))).resolves.toStrictEqual(first);
    await expect(byId(user, idOf(second))).resolves.toStrictEqual(second);
  });

  it('a held import another person reconciled the same bytes for still shows to its owner', async () => {
    const owner = await setup('sup-owner');
    const stranger = await setup('sup-stranger');
    await learnSigned(owner.user, owner.bank);
    await learnSigned(stranger.user, stranger.bank);
    const later = signedLater('SHOP');
    const held = await importFile(owner.user, later);
    const theirs = await importFile(stranger.user, later, stranger.bank);
    expect([held.status, theirs.status]).toStrictEqual(['held', 'reconciled']);

    await expect(shown(owner.user)).resolves.toContainEqual({ importId: idOf(held), status: 'held' });
    await expect(byId(owner.user, idOf(held))).resolves.toStrictEqual(held);
  });
});
