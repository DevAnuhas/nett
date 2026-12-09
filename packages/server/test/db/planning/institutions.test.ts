/**
 * Banks and wallets on places (UI run 5, contracts §B): accounts.bank_code holds a code from
 * @nett/core/institutions.ts: a bank on bank accounts and cards, a wallet provider on wallets. A
 * card network is refused on every place (D-130): routing keys on the bank code.
 * Synthetic only; every test makes its own owner.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { createAccount, updateAccount } from '../../../src/accounts.ts';
import type { CreateAccountInput } from '../../../src/contracts.ts';
import { asUser, createTestUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { unchecked } from './fixtures.ts';

const at = { now: new Date('2026-12-03T06:00:00Z') };

describe('institutions on places', () => {
  const users: TestUser[] = [];
  afterAll(async () => deleteTestUsers(...users));

  async function owner(label: string): Promise<TestUser> {
    const user = await createTestUser(label);
    users.push(user);
    return user;
  }

  it('stores any listed bank on bank accounts and cards, parser or not, and a wallet provider on wallets', async () => {
    const user = await owner('inst-create');
    const inputs: CreateAccountInput[] = [
      { kind: 'bank', name: 'Sample HNB savings', currency: 'LKR', bankCode: 'hnb' },
      { kind: 'credit_card', name: 'Sample BOC card', currency: 'LKR', bankCode: 'boc' },
      { kind: 'bank', name: 'Sample ComBank', currency: 'LKR', bankCode: 'combank' },
      { kind: 'wallet', name: 'Sample PayPal', currency: 'USD', bankCode: 'paypal' },
      { kind: 'wallet', name: 'Sample wallet', currency: 'LKR' },
    ];
    const made = await asUser(
      user,
      async (ctx) => {
        const out = [];
        for (const input of inputs) {
          // oxlint-disable-next-line no-await-in-loop -- one transaction runs one statement at a time
          out.push(await createAccount(ctx, input));
        }
        return out;
      },
      at,
    );
    expect(made.map((p) => [p.kind, p.bankCode])).toStrictEqual([
      ['bank', 'hnb'],
      ['credit_card', 'boc'],
      ['bank', 'combank'],
      ['wallet', 'paypal'],
      ['wallet', null],
    ]);
  });

  it.each([
    [{ kind: 'bank', name: 'Unknown bank', currency: 'LKR', bankCode: 'samplebank' }],
    [{ kind: 'bank', name: 'Wallet as bank', currency: 'LKR', bankCode: 'frimi' }],
    [{ kind: 'credit_card', name: 'Wallet as card', currency: 'LKR', bankCode: 'paypal' }],
    [{ kind: 'wallet', name: 'Bank as wallet', currency: 'LKR', bankCode: 'combank' }],
    [{ kind: 'bank', name: 'Card network as bank', currency: 'LKR', bankCode: 'visa' }],
    [{ kind: 'credit_card', name: 'Card network as card', currency: 'LKR', bankCode: 'visa' }],
    [{ kind: 'credit_card', name: 'Amex as card', currency: 'LKR', bankCode: 'amex' }],
    [{ kind: 'wallet', name: 'Card network as wallet', currency: 'LKR', bankCode: 'mastercard' }],
    [{ kind: 'cash', name: 'Cash with a bank', currency: 'LKR', bankCode: 'genie' }],
    [{ kind: 'investment', name: 'Fund with a bank', currency: 'LKR', bankCode: 'ndb' }],
  ])('refuses %j', async (input) => {
    const user = await owner('inst-refuse');
    await expect(
      asUser(user, async (ctx) => createAccount(ctx, unchecked<CreateAccountInput>(input)), at),
    ).rejects.toMatchObject({ code: 'invalid_input' });
  });

  it('changes the bank or wallet of an existing place, checked the same way', async () => {
    const user = await owner('inst-update');
    const result = await asUser(
      user,
      async (ctx) => {
        const card = await createAccount(ctx, {
          kind: 'credit_card',
          name: 'Sample card',
          currency: 'LKR',
          bankCode: 'combank',
        });
        const wallet = await createAccount(ctx, { kind: 'wallet', name: 'Sample e-wallet', currency: 'LKR' });
        const movedCard = await updateAccount(ctx, card.id, { bankCode: 'seylan' });
        const namedWallet = await updateAccount(ctx, wallet.id, { bankCode: 'genie' });
        return {
          card: movedCard.bankCode,
          wallet: namedWallet.bankCode,
          cardId: card.id,
          walletId: wallet.id,
        };
      },
      at,
    );
    expect([result.card, result.wallet]).toStrictEqual(['seylan', 'genie']);
    for (const [id, bankCode] of [
      [result.cardId, 'paypal'],
      [result.walletId, 'sampath'],
      [result.walletId, 'visa'],
      [result.cardId, 'samplebank'],
    ] as const) {
      // oxlint-disable-next-line no-await-in-loop -- each refusal is its own transaction
      await expect(
        asUser(user, async (ctx) => updateAccount(ctx, id, { bankCode }), at),
      ).rejects.toMatchObject({
        code: 'invalid_input',
      });
    }
  });

  it('refuses to re-file a card under a card network, and leaves its bank and aliases as they were', async () => {
    const user = await owner('inst-network');
    const card = await asUser(
      user,
      async (ctx) =>
        createAccount(ctx, {
          kind: 'credit_card',
          name: 'Sample ComBank card',
          currency: 'LKR',
          bankCode: 'combank',
          aliases: [{ kind: 'card_last4', value: '4321' }],
        }),
      at,
    );
    for (const bankCode of ['amex', 'visa'] as const) {
      // oxlint-disable-next-line no-await-in-loop -- each refusal is its own transaction
      await expect(
        asUser(user, async (ctx) => updateAccount(ctx, card.id, { bankCode }), at),
      ).rejects.toMatchObject({ code: 'invalid_input' });
    }
    const after = await asUser(
      user,
      async (ctx) => ({
        place: await ctx.tx<{ bank_code: string | null }[]>`
          select bank_code from nett.accounts where id = ${card.id}`,
        aliases: await ctx.tx<{ kind: string; value: string; bank_code: string | null }[]>`
          select kind, value, bank_code from nett.account_aliases where account_id = ${card.id} order by kind`,
      }),
      at,
    );
    expect(after.place.map((r) => r.bank_code)).toStrictEqual(['combank']);
    expect(after.aliases.map((r) => [r.kind, r.value, r.bank_code])).toStrictEqual([
      ['card_last4', '4321', 'combank'],
    ]);
  });

  it('refuses a provider on a place that cannot have one, on update too', async () => {
    const user = await owner('inst-update-cash');
    const cash = await asUser(
      user,
      async (ctx) => createAccount(ctx, { kind: 'cash', name: 'Sample pocket', currency: 'LKR' }),
      at,
    );
    await expect(
      asUser(user, async (ctx) => updateAccount(ctx, cash.id, { bankCode: 'genie' }), at),
    ).rejects.toMatchObject({ code: 'invalid_input' });
  });

  it('lets the database hold a wallet provider, and still no provider on cash', async () => {
    const user = await owner('inst-schema');
    const inserted = await asUser(
      user,
      async (ctx) =>
        ctx.tx<{ bank_code: string }[]>`
          insert into nett.accounts (kind, name, currency, bank_code)
          values ('wallet', 'Sample FriMi', 'LKR', 'frimi') returning bank_code`,
      at,
    );
    expect(inserted.map((r) => r.bank_code)).toStrictEqual(['frimi']);
    await expect(
      asUser(
        user,
        async (ctx) =>
          ctx.tx`insert into nett.accounts (kind, name, currency, bank_code) values ('cash', 'Sample tin', 'LKR', 'frimi')`,
        at,
      ),
    ).rejects.toMatchObject({ code: '23514' });
  });
});
