/**
 * The banks and wallets the website names, built from the one catalog and the parser registry
 * (packages/core) every time a page renders. Nothing here is typed by hand: when a bank gains a
 * parser or the catalog gains a row, the page changes with it.
 *
 * The website may say "reads" only about a bank Nett has a parser for, and "add an account at"
 * about any bank or wallet in the catalog. Card networks are catalog-only: no place picks them
 * (D-130), so they are not listed.
 */
import { tileMark } from '@nett/core/institution-tile.ts';
import type { TileMark } from '@nett/core/institution-tile.ts';
import { INSTITUTIONS, institutionSupport } from '@nett/core/institutions.ts';

export interface SiteInstitution {
  code: string;
  /** The catalog's full name. */
  name: string;
  /** What its tile shows: its logo file, or its letters. */
  mark: TileMark;
}

/** Wherever a bank's logo appears on the website, so does this line. */
export const INDEPENDENCE_LINE =
  'Nett is independent and not affiliated with any bank. Logos belong to their owners.';

/** Every bank and wallet a person can add an account at, in the catalog's order. */
export function addableInstitutions(): SiteInstitution[] {
  return INSTITUTIONS.filter((institution) => institution.kind !== 'card').map((institution) => ({
    code: institution.code,
    name: institution.name,
    mark: tileMark(institution),
  }));
}

/** The banks whose texts and statements Nett reads today: the ones the parser registry covers. */
export function institutionsRead(): SiteInstitution[] {
  return addableInstitutions().filter((institution) => institutionSupport(institution.code) !== 'manual');
}

/** Every logo file the website shows. The sync script copies exactly these from the web app's folder. */
export function siteLogoFiles(): string[] {
  return addableInstitutions().flatMap(({ mark }) => (mark.kind === 'logo' ? [mark.file] : []));
}
