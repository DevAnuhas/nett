/**
 * The banks and wallets a place can belong to (accounts.bank_code). Pure data plus helpers.
 *
 * Banks: every bank on the Central Bank of Sri Lanka's lists of licensed commercial banks and
 * licensed specialised banks that may take deposits from the public (checked as at 1 Dec 2026,
 * D-050). Wallets: the e-money wallets and PayPal people pay with. Codes are stable ids stored in
 * accounts.bank_code: 'combank' and 'sampath' are also the parser plug-in ids and never change.
 *
 * What Nett can read for an institution (`institutionSupport`) is derived from the parser
 * registry, never written here, so a bank's badge changes on its own when its parser lands.
 * Logos live in apps/web/public/institutions/ (sources: docs/brand-sources.md); null shows a
 * monogram tile.
 */
import type { BankParser } from './types.ts';
import { getParser } from './parsers/index.ts';

export type InstitutionKind = 'bank' | 'wallet';

export interface Institution {
  /** Stable id stored in accounts.bank_code; 'combank' and 'sampath' unchanged. */
  code: string;
  /** Full display name, e.g. 'Commercial Bank of Ceylon'. */
  name: string;
  /** Shown under the name, e.g. 'COMBANK', 'BOC', 'HNB'. */
  shortCode: string;
  kind: InstitutionKind;
  /** Extra filter terms ('commercial', 'hatton', 'peoples'). */
  aliases: string[];
  /** File name under apps/web/public/institutions/; null = monogram tile. */
  logo: string | null;
}

export type InstitutionSupport = 'sms_and_statements' | 'statements' | 'manual';

/** Banks in name order, then wallets in name order (the pickers show them as listed). */
export const INSTITUTIONS: readonly Institution[] = [
  { code: 'amana', name: 'Amana Bank', shortCode: 'AMANA', kind: 'bank', aliases: [], logo: null },
  {
    code: 'boc',
    name: 'Bank of Ceylon',
    shortCode: 'BOC',
    kind: 'bank',
    aliases: ['ceylon'],
    logo: 'boc.png',
  },
  {
    code: 'bochina',
    name: 'Bank of China',
    shortCode: 'BOCHINA',
    kind: 'bank',
    aliases: ['china'],
    logo: null,
  },
  {
    code: 'cargills',
    name: 'Cargills Bank',
    shortCode: 'CARGILLS',
    kind: 'bank',
    aliases: [],
    logo: 'cargills.png',
  },
  {
    code: 'citi',
    name: 'Citibank',
    shortCode: 'CITI',
    kind: 'bank',
    aliases: ['citigroup'],
    logo: 'citi.png',
  },
  {
    code: 'combank',
    name: 'Commercial Bank of Ceylon',
    shortCode: 'COMBANK',
    kind: 'bank',
    aliases: ['commercial', 'comb'],
    logo: 'combank.svg',
  },
  {
    code: 'deutsche',
    name: 'Deutsche Bank',
    shortCode: 'DB',
    kind: 'bank',
    aliases: [],
    logo: 'deutsche.png',
  },
  { code: 'dfcc', name: 'DFCC Bank', shortCode: 'DFCC', kind: 'bank', aliases: [], logo: null },
  { code: 'habib', name: 'Habib Bank', shortCode: 'HBL', kind: 'bank', aliases: [], logo: null },
  {
    code: 'hnb',
    name: 'Hatton National Bank',
    shortCode: 'HNB',
    kind: 'bank',
    aliases: ['hatton'],
    logo: 'hnb.png',
  },
  {
    code: 'hdfc',
    name: 'HDFC Bank of Sri Lanka',
    shortCode: 'HDFC',
    kind: 'bank',
    aliases: ['housing development finance'],
    logo: 'hdfc.svg',
  },
  {
    code: 'hsbc',
    name: 'HSBC',
    shortCode: 'HSBC',
    kind: 'bank',
    aliases: ['hongkong', 'shanghai'],
    logo: 'hsbc.png',
  },
  { code: 'indianbank', name: 'Indian Bank', shortCode: 'IB', kind: 'bank', aliases: [], logo: null },
  { code: 'iob', name: 'Indian Overseas Bank', shortCode: 'IOB', kind: 'bank', aliases: [], logo: null },
  {
    code: 'mcb',
    name: 'MCB Bank',
    shortCode: 'MCB',
    kind: 'bank',
    aliases: ['muslim commercial'],
    logo: 'mcb.svg',
  },
  {
    code: 'ndb',
    name: 'National Development Bank',
    shortCode: 'NDB',
    kind: 'bank',
    aliases: [],
    logo: 'ndb.png',
  },
  {
    code: 'nsb',
    name: 'National Savings Bank',
    shortCode: 'NSB',
    kind: 'bank',
    aliases: [],
    logo: 'nsb.png',
  },
  {
    code: 'ntb',
    name: 'Nations Trust Bank',
    shortCode: 'NTB',
    kind: 'bank',
    aliases: ['nations'],
    logo: 'ntb.png',
  },
  {
    code: 'pabc',
    name: 'Pan Asia Bank',
    shortCode: 'PABC',
    kind: 'bank',
    aliases: ['pan asia banking corporation'],
    logo: null,
  },
  {
    code: 'peoples',
    name: "People's Bank",
    shortCode: 'PEOPLES',
    kind: 'bank',
    aliases: ['people', 'peoples'],
    logo: 'peoples.png',
  },
  {
    code: 'psb',
    name: 'Pradeshiya Sanwardhana Bank',
    shortCode: 'PSB',
    kind: 'bank',
    aliases: ['regional development bank', 'rdb'],
    logo: 'psb.png',
  },
  {
    code: 'publicbank',
    name: 'Public Bank Berhad',
    shortCode: 'PBB',
    kind: 'bank',
    aliases: ['public bank'],
    logo: 'publicbank.svg',
  },
  {
    code: 'sampath',
    name: 'Sampath Bank',
    shortCode: 'SAMPATH',
    kind: 'bank',
    aliases: [],
    logo: 'sampath.png',
  },
  {
    code: 'sdb',
    name: 'Sanasa Development Bank',
    shortCode: 'SDB',
    kind: 'bank',
    aliases: ['sanasa'],
    logo: 'sdb.png',
  },
  { code: 'seylan', name: 'Seylan Bank', shortCode: 'SEYLAN', kind: 'bank', aliases: [], logo: 'seylan.png' },
  {
    code: 'scb',
    name: 'Standard Chartered',
    shortCode: 'SCB',
    kind: 'bank',
    aliases: ['stanchart', 'standard chartered bank'],
    logo: 'scb.svg',
  },
  { code: 'sbi', name: 'State Bank of India', shortCode: 'SBI', kind: 'bank', aliases: [], logo: 'sbi.png' },
  {
    code: 'smib',
    name: 'State Mortgage & Investment Bank',
    shortCode: 'SMIB',
    kind: 'bank',
    aliases: ['state mortgage and investment bank'],
    logo: 'smib.png',
  },
  {
    code: 'unionb',
    name: 'Union Bank',
    shortCode: 'UBC',
    kind: 'bank',
    aliases: ['union bank of colombo'],
    logo: null,
  },
  {
    code: 'genie',
    name: 'Dialog Genie',
    shortCode: 'GENIE',
    kind: 'wallet',
    aliases: ['dialog'],
    logo: 'genie.png',
  },
  {
    code: 'frimi',
    name: 'FriMi',
    shortCode: 'FRIMI',
    kind: 'wallet',
    aliases: ['nations trust'],
    logo: 'frimi.png',
  },
  { code: 'paypal', name: 'PayPal', shortCode: 'PAYPAL', kind: 'wallet', aliases: [], logo: 'paypal.png' },
];

const BY_CODE: ReadonlyMap<string, Institution> = new Map(INSTITUTIONS.map((i) => [i.code, i]));

export function institutionByCode(code: string): Institution | null {
  return BY_CODE.get(code) ?? null;
}

/** What a parser plug-in can read: SMS and statements, statements only, or nothing (manual). */
export function supportFrom(parser: Pick<BankParser, 'smsSenders'> | null): InstitutionSupport {
  if (parser === null) return 'manual';
  return parser.smsSenders.length > 0 ? 'sms_and_statements' : 'statements';
}

/** Derived from the parser registry, never hand-written. */
export function institutionSupport(code: string): InstitutionSupport {
  return supportFrom(getParser(code));
}
