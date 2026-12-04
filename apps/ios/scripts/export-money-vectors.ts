/**
 * Exports money formatting vectors from core's real `formatMoney` / `formatMoneyWhole`
 * (packages/core/src/money.ts) for the Swift `MoneyFormatter` tests, which must produce the same
 * string for every vector (docs/ios/ARCHITECTURE.md §12).
 *
 * Coverage: every currency in core's exponent and symbol tables plus one it does not list (code
 * prefix, default exponent), zero, ±1, rounding boundaries of every exponent (x.49 / x.50 / x.99 of
 * the major unit), grouping, the largest safe integers, and every sign option with and without the code.
 *
 * Run: bun apps/ios/scripts/export-money-vectors.ts           (writes the fixture)
 *      bun apps/ios/scripts/export-money-vectors.ts --check   (exits 1 when the fixture drifted)
 */
// oxlint-disable-next-line import/no-nodejs-modules -- a Bun build script, never shipped (as root scripts/**)
import { readFile, writeFile } from 'node:fs/promises';
// oxlint-disable-next-line import/no-nodejs-modules -- see above
import path from 'node:path';
import { exponent, formatMoney, formatMoneyWhole } from '../../../packages/core/src/money.ts';
import type { FormatOptions } from '../../../packages/core/src/money.ts';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const TARGET = path.join(ROOT, 'apps/ios/NettKit/Tests/NettKitTests/Fixtures/money/vectors.json');

/** Every code in core's EXPONENTS and SYMBOLS tables, then one core does not know. */
const CURRENCIES = [
  'LKR',
  'USD',
  'EUR',
  'GBP',
  'AUD',
  'SGD',
  'INR',
  'CAD',
  'CHF',
  'AED',
  'HKD',
  'NZD',
  'JPY',
  'KRW',
  'VND',
  'IDR',
  'KWD',
  'BHD',
  'OMR',
  'JOD',
  'XAF',
] as const;

const SIGNS: readonly NonNullable<FormatOptions['sign']>[] = ['auto', 'always', 'never'];
const MAX_SAFE = Number.MAX_SAFE_INTEGER;

/** Amounts that exercise padding, grouping and the extremes, both signs. */
function formatAmounts(): number[] {
  const positive = [1, 99, 1001, 85_050, 123_456_789, MAX_SAFE];
  return [0, ...positive, ...positive.map((n) => -n)];
}

/** The sign options without `code`, then `code` with the default sign: the prefix is independent. */
const OPTIONS: readonly FormatOptions[] = [
  ...SIGNS.map((sign) => ({ sign, code: false })),
  { sign: 'auto', code: true },
];

/** Half-unit boundaries for this currency's exponent: rounding to whole major units. */
function wholeAmounts(currency: string): number[] {
  const unit = 10 ** exponent(currency);
  const half = Math.floor(unit / 2);
  const around = [
    0,
    1,
    half - 1,
    half,
    half + 1,
    unit - 1,
    unit,
    unit + half - 1,
    unit + half,
    146_492 * unit + unit - 1,
    1_240_100 * unit + half,
    // The largest safe whole amount: MAX_SAFE itself would round past the safe range (core throws).
    MAX_SAFE - (MAX_SAFE % unit),
  ];
  const unique = [...new Set(around.filter((n) => n >= 0))];
  return [...unique, ...unique.filter((n) => n !== 0).map((n) => -n)];
}

type FormatVector = [currency: string, minor: number, sign: string, code: boolean, expected: string];
type WholeVector = [currency: string, minor: number, expected: string];

interface Vectors {
  source: string;
  formatColumns: string[];
  format: FormatVector[];
  wholeColumns: string[];
  whole: WholeVector[];
}

function buildVectors(): Vectors {
  const format: FormatVector[] = [];
  const whole: WholeVector[] = [];
  for (const currency of CURRENCIES) {
    for (const minor of formatAmounts()) {
      for (const { sign = 'auto', code = false } of OPTIONS) {
        format.push([currency, minor, sign, code, formatMoney({ minor, currency }, { sign, code })]);
      }
    }
    for (const minor of wholeAmounts(currency)) {
      whole.push([currency, minor, formatMoneyWhole({ minor, currency })]);
    }
  }
  return {
    source: 'packages/core/src/money.ts via apps/ios/scripts/export-money-vectors.ts',
    formatColumns: ['currency', 'minor', 'sign', 'code', 'expected'],
    format,
    wholeColumns: ['currency', 'minor', 'expected'],
    whole,
  };
}

/** `["LKR", 1, "auto"]`: an array of scalars as the repository formatter writes it. */
function inline(values: readonly unknown[]): string {
  return `[${values.map((value) => JSON.stringify(value)).join(', ')}]`;
}

function rows(list: readonly (readonly unknown[])[]): string {
  return list.map((row) => `    ${inline(row)}`).join(',\n');
}

/** One vector per line, so the repository formatter leaves the file as it is. */
function render(vectors: Vectors): string {
  return [
    '{',
    `  "source": ${JSON.stringify(vectors.source)},`,
    `  "formatColumns": ${inline(vectors.formatColumns)},`,
    '  "format": [',
    rows(vectors.format),
    '  ],',
    `  "wholeColumns": ${inline(vectors.wholeColumns)},`,
    '  "whole": [',
    rows(vectors.whole),
    '  ]',
    '}',
    '',
  ].join('\n');
}

async function main(): Promise<void> {
  const vectors = buildVectors();
  const count = vectors.format.length + vectors.whole.length;
  if (process.argv.includes('--check')) {
    const onDisk: unknown = JSON.parse(await readFile(TARGET, 'utf8').catch(() => 'null'));
    if (JSON.stringify(onDisk) !== JSON.stringify(vectors)) {
      process.stderr.write(
        'export-money-vectors: Fixtures/money/vectors.json drifted from formatMoney.\n' +
          'Run: bun apps/ios/scripts/export-money-vectors.ts\n',
      );
      process.exitCode = 1;
      return;
    }
    process.stdout.write(`export-money-vectors: ${count} vectors match core's formatMoney\n`);
    return;
  }
  await writeFile(TARGET, render(vectors));
  process.stdout.write(`export-money-vectors: wrote ${count} vectors to ${path.relative(ROOT, TARGET)}\n`);
}

// oxlint-disable-next-line node/no-top-level-await -- a standalone Bun entry point, never require()d
await main();
