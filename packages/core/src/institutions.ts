/**
 * The one catalog of banks, card networks and wallets, shared by the web and the iPhone app (D-050,
 * D-130). A place stores a bank's or wallet's code in accounts.bank_code. Pure data plus helpers.
 *
 * Banks: every bank on the Central Bank of Sri Lanka's lists of licensed commercial banks and
 * licensed specialised banks that may take deposits from the public (checked as at 1 Dec 2026,
 * D-050). Wallets: the e-money wallets and PayPal people pay with. Cards: the common card
 * networks, catalog-only for now: no kind of place picks them (D-130). Codes are stable ids stored in accounts.bank_code: 'combank' and
 * 'sampath' are also the parser plug-in ids and never change. Installed iPhone builds know the
 * first 32 rows: new rows only ever go after them.
 *
 * Logos live in apps/web/public/institutions/ (sources: docs/brand-sources.md); null shows a
 * monogram. Every mark sits on the same tile, in both apps and both themes: institution-tile.ts,
 * which the browser can load (this file cannot: it reads the parser registry).
 */
import type { AccountKind, BankParser } from './types.ts';
import { getParser } from './parsers/index.ts';

/** Every kind of row. `card` rows are catalog-only: no kind of place picks them yet (D-130). */
export const INSTITUTION_KINDS = ['bank', 'card', 'wallet'] as const;
export type InstitutionKind = (typeof INSTITUTION_KINDS)[number];

export interface Institution {
  /** Stable id stored in accounts.bank_code; 'combank' and 'sampath' unchanged. */
  code: string;
  /** Full display name, e.g. 'Commercial Bank of Ceylon'. */
  name: string;
  /**
   * Search term and the monogram's first choice, e.g. 'COMBANK', 'BOC', 'HNB'. Not shown on the
   * web (D-130); installed iPhone builds still show it under the name.
   */
  shortCode: string;
  kind: InstitutionKind;
  /** Extra filter terms ('commercial', 'hatton', 'peoples'). */
  aliases: string[];
  /** File name under apps/web/public/institutions/; null = monogram tile. */
  logo: string | null;
  /**
   * The SMS sender ids this institution's alerts come from, in `normalizeSender`'s form (D-132), so
   * a person need not type theirs. Only ids the bank itself confirms, verified by the owner; none
   * ships yet. Not a plug-in bank's (its parser lists those).
   */
  smsSenders?: readonly string[];
}

/**
 * What a parser plug-in can read for an institution. Deprecated (D-130): neither app shows it any
 * more; `GET /v1/institutions` still sends it, unchanged, because installed iPhone builds decode it.
 */
export type InstitutionSupport = 'sms_and_statements' | 'statements' | 'manual';

/**
 * Banks in name order, then wallets in name order: the 32 rows installed builds know. Then card
 * networks in name order. The pickers show each kind as listed.
 */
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
    logo: 'bochina.png',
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
    logo: 'combank.png',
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
  { code: 'habib', name: 'Habib Bank', shortCode: 'HBL', kind: 'bank', aliases: [], logo: 'habib.png' },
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
    logo: null,
  },
  {
    code: 'hsbc',
    name: 'HSBC',
    shortCode: 'HSBC',
    kind: 'bank',
    aliases: ['hongkong', 'shanghai'],
    logo: 'hsbc.png',
  },
  {
    code: 'indianbank',
    name: 'Indian Bank',
    shortCode: 'IB',
    kind: 'bank',
    aliases: [],
    logo: 'indianbank.png',
  },
  { code: 'iob', name: 'Indian Overseas Bank', shortCode: 'IOB', kind: 'bank', aliases: [], logo: null },
  {
    code: 'mcb',
    name: 'MCB Bank',
    shortCode: 'MCB',
    kind: 'bank',
    aliases: ['muslim commercial'],
    logo: 'mcb.png',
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
    logo: null,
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
    logo: null,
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
  { code: 'sbi', name: 'State Bank of India', shortCode: 'SBI', kind: 'bank', aliases: [], logo: null },
  {
    code: 'smib',
    name: 'State Mortgage & Investment Bank',
    shortCode: 'SMIB',
    kind: 'bank',
    aliases: ['state mortgage and investment bank'],
    logo: null,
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
    // Dialog renamed Genie to Dialog Pay (genie.lk, its App Store app); the code never changes.
    name: 'Dialog Pay',
    shortCode: 'GENIE',
    kind: 'wallet',
    aliases: ['dialog', 'genie'],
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
  {
    code: 'amex',
    name: 'American Express',
    shortCode: 'AMEX',
    kind: 'card',
    aliases: ['amex'],
    logo: 'amex.png',
  },
  {
    code: 'mastercard',
    name: 'Mastercard',
    shortCode: 'MASTERCARD',
    kind: 'card',
    aliases: ['master card'],
    logo: 'mastercard.png',
  },
  {
    code: 'unionpay',
    name: 'UnionPay',
    shortCode: 'UNIONPAY',
    kind: 'card',
    aliases: ['union pay', 'china unionpay', 'cup'],
    logo: null,
  },
  { code: 'visa', name: 'Visa', shortCode: 'VISA', kind: 'card', aliases: [], logo: 'visa.png' },
];

const BY_CODE: ReadonlyMap<string, Institution> = new Map(INSTITUTIONS.map((i) => [i.code, i]));

export function institutionByCode(code: string): Institution | null {
  return BY_CODE.get(code) ?? null;
}

/**
 * Which institutions a place of each kind can belong to (D-130): a bank account and a credit card
 * their bank, a wallet its provider, every other kind none. A card names its bank, never its card
 * network, because SMS and statement routing keys on the bank code: a card filed under its network
 * would silently lose capture. The card rows are catalog-only until the owner decides.
 */
const KINDS_FOR_PLACE: Readonly<Partial<Record<AccountKind, readonly InstitutionKind[]>>> = {
  bank: ['bank'],
  credit_card: ['bank'],
  wallet: ['wallet'],
};

export function institutionKindsFor(place: AccountKind): readonly InstitutionKind[] {
  return KINDS_FOR_PLACE[place] ?? [];
}

/** A place's choices, kind by kind in `institutionKindsFor` order, each in catalog order. */
export function institutionsFor(place: AccountKind): Institution[] {
  return institutionKindsFor(place).flatMap((kind) => INSTITUTIONS.filter((i) => i.kind === kind));
}

/** Whether a code is a listed institution a place of this kind can belong to. */
export function institutionFitsPlace(place: AccountKind, code: string): boolean {
  const institution = institutionByCode(code);
  return institution !== null && institutionKindsFor(place).includes(institution.kind);
}

/** What a parser plug-in can read: SMS and statements, statements only, or nothing (manual). */
export function supportFrom(parser: Pick<BankParser, 'smsSenders'> | null): InstitutionSupport {
  if (parser === null) return 'manual';
  return parser.smsSenders.length > 0 ? 'sms_and_statements' : 'statements';
}

/**
 * Derived from the parser registry, never hand-written. Deprecated (D-130): kept only for
 * `GET /v1/institutions`, which installed iPhone builds decode.
 */
export function institutionSupport(code: string): InstitutionSupport {
  return supportFrom(getParser(code));
}
