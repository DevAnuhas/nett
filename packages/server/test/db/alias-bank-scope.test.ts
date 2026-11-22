/** Routing aliases are unique per bank (migration 20261203400000), found by the acceptance journeys. */
import { afterAll, describe, expect, it } from 'vitest';
import { createAccount } from '../../src/accounts.ts';
import type { Ctx } from '../../src/db.ts';
import { ingestSms } from '../../src/ingest.ts';
import { asUser, createTestUser, deleteTestUsers } from './helpers.ts';
import type { TestUser } from './helpers.ts';

/** The scenario pair: both account numbers end in 0001. */
async function addBothBanks(ctx: Ctx) {
  const combank = await createAccount(ctx, {
    kind: 'bank',
    name: 'ComBank Savings',
    currency: 'LKR',
    bankCode: 'combank',
    aliases: [
      { kind: 'account_number', value: '8000000001' },
      { kind: 'account_suffix', value: '0001' },
      { kind: 'card_last4', value: '1234' },
    ],
  });
  const sampath = await createAccount(ctx, {
    kind: 'bank',
    name: 'Sampath Savings',
    currency: 'LKR',
    bankCode: 'sampath',
    aliases: [
      { kind: 'account_number', value: '100000000001' },
      { kind: 'account_suffix', value: '0001' },
    ],
  });
  return { combank, sampath };
}

describe('account aliases are scoped by bank', () => {
  const users: TestUser[] = [];
  async function freshUser(): Promise<TestUser> {
    const user = await createTestUser('alias-scope');
    users.push(user);
    return user;
  }

  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  it('lets two banks share the same last four digits', async () => {
    const { combank, sampath } = await asUser(await freshUser(), addBothBanks);
    expect([combank.bankCode, sampath.bankCode]).toStrictEqual(['combank', 'sampath']);
  });

  it('still refuses the same suffix twice at one bank', async () => {
    const user = await freshUser();
    await asUser(user, addBothBanks);
    await expect(
      asUser(user, async (ctx) =>
        createAccount(ctx, {
          kind: 'bank',
          name: 'ComBank Current',
          currency: 'LKR',
          bankCode: 'combank',
          aliases: [{ kind: 'account_suffix', value: '0001' }],
        }),
      ),
    ).rejects.toMatchObject({ code: 'conflict' });
  });

  it('keeps payee patterns unique per owner', async () => {
    const user = await freshUser();
    await asUser(user, async (ctx) =>
      createAccount(ctx, {
        kind: 'person',
        name: 'Kamal Silva',
        aliases: [{ kind: 'payee_pattern', value: 'KAMAL SILVA' }],
      }),
    );
    await expect(
      asUser(user, async (ctx) =>
        createAccount(ctx, {
          kind: 'person',
          name: 'Kamal S',
          aliases: [{ kind: 'payee_pattern', value: 'KAMAL SILVA' }],
        }),
      ),
    ).rejects.toMatchObject({ code: 'conflict' });
  });

  it('routes a Sampath SMS for AC **0001 to Sampath, not ComBank', async () => {
    const user = await freshUser();
    await asUser(user, addBothBanks);
    const result = await asUser(user, async (ctx) =>
      ingestSms(ctx, {
        text: 'LKR 1,250.00 debited from AC **0001 via POS at SAMPLE CAFE 40000001\n26/11/2026 14:14:01\nTo Inq Call 0112303050\nGet protected -Do not Share OTP',
        sender: 'SAMPATHTXN',
        receivedAt: '2026-11-26T14:15:00+05:30',
        via: 'test',
      }),
    );
    expect(result.status).toBe('accepted');
    const routed = await asUser(
      user,
      async ({ tx }) =>
        tx<{ name: string }[]>`
        select a.name from nett.transactions t
        join nett.ledger_lines l on l.transaction_id = t.id
        join nett.accounts a on a.id = l.account_id
        where a.kind = 'bank' and t.description ilike '%SAMPLE CAFE%'`,
    );
    expect(routed.map((r) => r.name)).toStrictEqual(['Sampath Savings']);
  });
});
