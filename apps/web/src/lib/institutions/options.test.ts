import { describe, expect, it } from 'vitest';
import { INSTITUTIONS } from '@nett/core/institutions.ts';
import { institutionChoices } from './options';

function codesOf(kind: string): string[] {
  return INSTITUTIONS.filter((i) => i.kind === kind).map((i) => i.code);
}

describe('institutionChoices', () => {
  it('gives each place the institutions it can belong to: banks for accounts and cards, wallets', () => {
    const choices = institutionChoices();
    expect(choices.bank.map((o) => o.code)).toStrictEqual(codesOf('bank'));
    expect(choices.credit_card.map((o) => o.code)).toStrictEqual(codesOf('bank'));
    expect(choices.wallet.map((o) => o.code)).toStrictEqual(['genie', 'frimi', 'paypal']);
  });

  it('offers no card network to any place: they are catalog-only (D-130)', () => {
    const { bank, credit_card: card, wallet } = institutionChoices();
    expect([...bank, ...card, ...wallet].filter((o) => o.kind === 'card')).toStrictEqual([]);
    expect(codesOf('card').length).toBeGreaterThan(0);
  });

  it('sends the browser plain catalog rows, without what Nett reads (D-130)', () => {
    const { bank, credit_card: card, wallet } = institutionChoices();
    const fields = new Set([...bank, ...card, ...wallet].flatMap((o) => Object.keys(o)));
    expect(fields).toStrictEqual(new Set(['aliases', 'code', 'kind', 'logo', 'name', 'shortCode']));
  });
});
