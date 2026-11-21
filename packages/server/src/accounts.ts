/** Owner: planning builder. Places: accounts, people, categories, income sources, aliases. */
import type { Ctx } from './db.ts';
import type { AccountSummary, CreateAccountInput, PersonBalance } from './contracts.ts';
import type { AccountKind } from '@nett/core/types.ts';
import { notImplementedAsync } from './errors.ts';

export async function listAccounts(
  _ctx: Ctx,
  _opts?: { kinds?: AccountKind[]; includeArchived?: boolean },
): Promise<AccountSummary[]> {
  return notImplementedAsync('listAccounts');
}
/** Money places (bank, card, cash, wallet, investment) with balances + verification chips. */
export async function getBalances(_ctx: Ctx): Promise<AccountSummary[]> {
  return notImplementedAsync('getBalances');
}
export async function createAccount(_ctx: Ctx, _input: CreateAccountInput): Promise<AccountSummary> {
  return notImplementedAsync('createAccount');
}
export async function updateAccount(
  _ctx: Ctx,
  _id: string,
  _patch: Partial<Pick<CreateAccountInput, 'name' | 'icon' | 'isSpendable' | 'numberMasked'>>,
): Promise<AccountSummary> {
  return notImplementedAsync('updateAccount');
}
export async function archiveAccount(_ctx: Ctx, _id: string): Promise<void> {
  return notImplementedAsync('archiveAccount');
}
export async function addAlias(
  _ctx: Ctx,
  _accountId: string,
  _alias: NonNullable<CreateAccountInput['aliases']>[number],
): Promise<void> {
  return notImplementedAsync('addAlias');
}
export async function getPeopleBalances(_ctx: Ctx): Promise<PersonBalance[]> {
  return notImplementedAsync('getPeopleBalances');
}
