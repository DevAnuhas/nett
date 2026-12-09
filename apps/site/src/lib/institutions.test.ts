import { INSTITUTIONS, institutionSupport } from '@nett/core/institutions.ts';
import { describe, expect, it } from 'vitest';
import { institutionLogoSrc } from './institution-files';
import { INDEPENDENCE_LINE, addableInstitutions, institutionsRead, siteLogoFiles } from './institutions';

/** The banks the parser registry covers, by the catalog's own account. */
function parsed(): string[] {
  return INSTITUTIONS.filter((row) => row.kind !== 'card' && institutionSupport(row.code) !== 'manual').map(
    (row) => row.code,
  );
}

/** A listed institution that shows neither a stored logo nor one to three letters. */
function hasNoMark(mark: { kind: string; file?: string; text?: string }): boolean {
  return mark.kind === 'logo' ? mark.file === '' : !/^.{1,3}$/u.test(mark.text ?? '');
}

/** Every logo file the catalog names. */
function catalogLogos(): Set<string> {
  return new Set(INSTITUTIONS.flatMap((row) => (row.logo === null ? [] : [row.logo])));
}

describe('the banks the website names', () => {
  it('says "reads" about exactly the banks Nett has a parser for', () => {
    expect(institutionsRead().map((institution) => institution.code)).toStrictEqual(parsed());
  });

  it('reads Commercial Bank and Sampath today, and says so by their catalog names', () => {
    expect(institutionsRead().map((institution) => institution.name)).toStrictEqual([
      'Commercial Bank of Ceylon',
      'Sampath Bank',
    ]);
  });

  it('lists every bank and wallet in the catalog as somewhere to add an account, and no card network', () => {
    const listed = addableInstitutions().map((institution) => institution.code);
    expect(listed).toStrictEqual(INSTITUTIONS.filter((row) => row.kind !== 'card').map((row) => row.code));
    expect(listed.filter((code) => ['visa', 'mastercard', 'amex', 'unionpay'].includes(code))).toStrictEqual(
      [],
    );
  });

  it('gives every one a mark for its tile: its stored logo, or at most three letters', () => {
    expect(addableInstitutions().filter((institution) => hasNoMark(institution.mark))).toStrictEqual([]);
  });

  it('shows a logo only for an institution the catalog has one for', () => {
    const catalog = catalogLogos();
    expect(siteLogoFiles().filter((file) => !catalog.has(file))).toStrictEqual([]);
    expect(siteLogoFiles()).toContain('combank.png');
  });

  it('serves a logo from the website’s own folder, never another host', () => {
    expect(institutionLogoSrc('combank.png')).toBe('/institutions/combank.png');
  });

  it('says Nett is independent of every bank, in these words', () => {
    expect(INDEPENDENCE_LINE).toBe(
      'Nett is independent and not affiliated with any bank. Logos belong to their owners.',
    );
  });
});
