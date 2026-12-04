/**
 * The picker's rows, built on the server: the registry plus what Nett reads for each, as plain data.
 * Server-only because the support badge comes from the parser registry, which must not ship to the
 * browser (the picker itself only needs filter.ts).
 */
import 'server-only';
import { INSTITUTIONS, institutionSupport } from '@nett/core/institutions.ts';
import type { InstitutionKind } from '@nett/core/institutions.ts';
import type { InstitutionOption } from './filter';

export function institutionOptions(kind: InstitutionKind): InstitutionOption[] {
  return INSTITUTIONS.filter((i) => i.kind === kind).map((i): InstitutionOption => ({
    code: i.code,
    name: i.name,
    shortCode: i.shortCode,
    kind: i.kind,
    aliases: [...i.aliases],
    logo: i.logo,
    support: institutionSupport(i.code),
  }));
}
