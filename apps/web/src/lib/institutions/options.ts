/**
 * The pickers' rows, built on the server: for each kind of place, the catalog rows it can belong to
 * (core's institutionsFor), as plain data. Server-only because the catalog module reads the parser
 * registry, which must not ship to the browser (the picker itself only needs filter.ts).
 */
import 'server-only';
import { institutionsFor } from '@nett/core/institutions.ts';
import type { AccountKindChoice } from '@/lib/onboarding/account-input';
import type { InstitutionOption } from './filter';

function optionsFor(place: AccountKindChoice): InstitutionOption[] {
  return institutionsFor(place).map((i): InstitutionOption => ({
    code: i.code,
    name: i.name,
    shortCode: i.shortCode,
    kind: i.kind,
    aliases: [...i.aliases],
    logo: i.logo,
  }));
}

/** Banks for a bank account and a card, wallets for a wallet; card networks for none (D-130). */
export function institutionChoices(): Readonly<Record<AccountKindChoice, InstitutionOption[]>> {
  return { bank: optionsFor('bank'), credit_card: optionsFor('credit_card'), wallet: optionsFor('wallet') };
}
