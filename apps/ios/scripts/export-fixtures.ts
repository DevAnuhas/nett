/**
 * Exports what the iPhone app's SMS filter is built and tested from (docs/ios/ARCHITECTURE.md §5.1):
 *
 *   apps/ios/NettKit/Sources/NettKit/SMS/SMSPatterns.swift
 *       shortcut/manifest.json's patterns as Swift raw strings, the manifest version, and
 *       SHORTCUT_TEST_ALERT / SHORTCUT_TEST_MARKER from packages/core/src/parsers/shortcut.ts
 *   apps/ios/NettKit/Tests/NettKitTests/Fixtures/sms/corpus.json
 *       every text of the Shortcut corpus (packages/core/test/parsers/shortcut-corpus.ts and
 *       parsers/fixtures/shortcut.ts, plus seeded builder renderings) with `shortcutDecision` and
 *       the four Match Text results behind it. Synthetic texts only.
 *
 * Usage:
 *   bun apps/ios/scripts/export-fixtures.ts          write both files
 *   bun apps/ios/scripts/export-fixtures.ts --check  exit 1 when either file differs (CI)
 *
 * Refuses to run when the manifest's patterns differ from core's SHORTCUT_PATTERNS: the shipped
 * Shortcut is then out of date and must be rebuilt first (docs/shortcut.md).
 */
// oxlint-disable import/no-nodejs-modules -- a bun CLI script (scripts/** has the same exemption)
import { readFile, writeFile } from 'node:fs/promises';
import {
  ONE_TIME_CODE_TEXTS,
  PERSONAL_TEXTS,
  PHONE_GAP_TEXTS,
  PROMO_TEXTS,
} from '../../../packages/core/src/parsers/fixtures/shortcut.ts';
import {
  SHORTCUT_PATTERNS,
  SHORTCUT_TEST_ALERT,
  SHORTCUT_TEST_MARKER,
  decide,
  shortcutMatches,
} from '../../../packages/core/src/parsers/shortcut.ts';
import type { ShortcutDecision, ShortcutMatches } from '../../../packages/core/src/parsers/shortcut.ts';
import {
  FIXTURES,
  renderAlerts,
  testAlertAsTheBankPrintsIt,
} from '../../../packages/core/test/parsers/shortcut-corpus.ts';
import type { AlertSpec } from '../../../packages/core/test/parsers/shortcut-corpus.ts';

/** Repo-relative paths (resolved from this file, so the script runs from any directory). */
const FILES = {
  manifest: 'shortcut/manifest.json',
  swift: 'apps/ios/NettKit/Sources/NettKit/SMS/SMSPatterns.swift',
  corpus: 'apps/ios/NettKit/Tests/NettKitTests/Fixtures/sms/corpus.json',
} as const;

function repoUrl(relative: string): URL {
  return new URL(`../../../${relative}`, import.meta.url);
}

/** The manifest's patterns in the order the Shortcut runs them. */
const PATTERN_KEYS = ['invisible', 'footer', 'otp', 'moneyAlert', 'codeLeft', 'alert'] as const;
type PatternKey = (typeof PATTERN_KEYS)[number];

/** How many builder renderings to add (each yields one text per alert template). */
const GENERATED_SPECS = 40;
const SEED = 20_261_204;

interface Manifest {
  version: number;
  patterns: Record<PatternKey, string>;
}

interface CorpusEntry {
  source: string;
  text: string;
  decision: ShortcutDecision;
  matches: ShortcutMatches;
}

function fail(message: string): never {
  throw new Error(message);
}

function readManifest(raw: unknown): Manifest {
  if (typeof raw !== 'object' || raw === null) fail('shortcut/manifest.json is not an object');
  const version: unknown = Reflect.get(raw, 'version');
  const patterns: unknown = Reflect.get(raw, 'patterns');
  if (typeof version !== 'number' || !Number.isInteger(version)) fail('manifest version is not an integer');
  if (typeof patterns !== 'object' || patterns === null) fail('manifest has no patterns');
  const read = (key: PatternKey): string => {
    const value: unknown = Reflect.get(patterns, key);
    return typeof value === 'string' ? value : fail(`manifest pattern ${key} is missing`);
  };
  return {
    version,
    patterns: {
      invisible: read('invisible'),
      footer: read('footer'),
      otp: read('otp'),
      moneyAlert: read('moneyAlert'),
      codeLeft: read('codeLeft'),
      alert: read('alert'),
    },
  };
}

/** Patterns that differ between the shipped manifest and core's sources. */
function staleKeys(manifest: Manifest): PatternKey[] {
  return PATTERN_KEYS.filter((key) => manifest.patterns[key] !== SHORTCUT_PATTERNS[key]);
}

/**
 * A Swift raw string literal for `value`: as many `#` as it takes for no `"#…` or `\#…` inside to
 * end the literal or start an escape. Refuses characters a one-line literal cannot hold as-is.
 */
export function swiftRawString(value: string): string {
  if (/[\n\r]/u.test(value)) fail('a pattern contains a line break');
  if (/[^ -~]/u.test(value)) fail('a pattern contains a non-ASCII or control character');
  let hashes = '#';
  while (value.includes(`"${hashes}`) || value.includes(`\\${hashes}`)) hashes += '#';
  return `${hashes}"${value}"${hashes}`;
}

const SWIFT_NAMES: Record<PatternKey, { name: string; doc: string }> = {
  invisible: { name: 'invisible', doc: 'Step 1: zero-width characters and the soft hyphen, removed.' },
  footer: { name: 'footer', doc: "Step 2: the banks' do-not-share footers, replaced by a space." },
  otp: { name: 'otp', doc: 'Step 3: any mention of a one-time code.' },
  moneyAlert: {
    name: 'moneyAlert',
    doc: "Step 3, the exception: a money-moved alert ('LKR 500.00 debited from AC ...').",
  },
  codeLeft: {
    name: 'codeLeft',
    doc: 'Step 3, the exception: anything code-like left once the footers are gone.',
  },
  alert: { name: 'alert', doc: 'Step 4: the bank alert signatures (send only what matches).' },
};

function swiftSource(manifest: Manifest): string {
  const lines = [
    '// Generated by apps/ios/scripts/export-fixtures.ts from shortcut/manifest.json and',
    '// packages/core/src/parsers/shortcut.ts. Do not edit: run `bun apps/ios/scripts/export-fixtures.ts`.',
    '',
    "/// The nett Shortcut's patterns (D-047), exactly as shipped in shortcut/manifest.json, for",
    '/// `NSRegularExpression` (ICU, as the Shortcuts app runs them). docs/ios/ARCHITECTURE.md §5.1.',
    'public enum SMSPatterns {',
    '  /// The manifest version these patterns come from.',
    `  public static let manifestVersion = ${String(manifest.version)}`,
    '',
  ];
  for (const key of PATTERN_KEYS) {
    const { name, doc } = SWIFT_NAMES[key];
    lines.push(`  /// ${doc}`, `  public static let ${name} = ${swiftRawString(manifest.patterns[key])}`, '');
  }
  lines.push(
    '  /// Marks the test alert: ingest answers `test`, marks the device heard and stores nothing.',
    `  public static let testMarker = ${swiftRawString(SHORTCUT_TEST_MARKER)}`,
    '',
    '  /// What "Test it" sends: a ComBank purchase in the bank\'s exact format with the test marker.',
    `  public static let testAlert = ${swiftRawString(SHORTCUT_TEST_ALERT)}`,
    '}',
    '',
  );
  return lines.join('\n');
}

/** Park-Miller's minimal standard generator (integer maths only, exact in doubles), seeded, so the
 * generated texts (and `--check`) never change by chance. Returns [0, 1). */
function prng(seed: number): () => number {
  const modulus = 2_147_483_647;
  let state = (seed % (modulus - 1)) + 1;
  return () => {
    state = (state * 48_271) % modulus;
    return (state - 1) / (modulus - 1);
  };
}

const FIRST = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const MIDDLE = `${FIRST}0123456789 .*&'/-`;
const LAST = `${FIRST}0123456789`;

/** Specs shaped like the property test's (`[A-Z][A-Z0-9 .*&'/-]{2,30}[A-Z0-9]` descriptors). */
function generatedSpecs(count: number): AlertSpec[] {
  const next = prng(SEED);
  const int = (min: number, max: number): number => min + Math.floor(next() * (max - min + 1));
  const pick = (alphabet: string): string => alphabet.charAt(int(0, alphabet.length - 1));
  return Array.from({ length: count }, () => {
    const middle = Array.from({ length: int(2, 30) }, () => pick(MIDDLE)).join('');
    return {
      descriptor: `${pick(FIRST)}${middle}${pick(LAST)}`,
      at: {
        year: int(2026, 2027),
        month: int(1, 12),
        day: int(1, 28),
        hour: int(0, 23),
        minute: int(0, 59),
        second: int(0, 59),
      },
      amount: int(1, 99_999_999),
      last4: Array.from({ length: 4 }, () => String(int(0, 9))).join(''),
    };
  });
}

function labelled(name: string, texts: readonly string[]): { source: string; text: string }[] {
  return texts.map((text, i) => ({ source: `${name}[${String(i)}]`, text }));
}

/** Every corpus text once (first source wins), with what the phone decides and why. */
function corpus(): CorpusEntry[] {
  const all = [
    ...FIXTURES.map((f) => ({ source: f.source, text: f.text })),
    ...generatedSpecs(GENERATED_SPECS).flatMap((spec, i) =>
      renderAlerts(spec).map((f) => ({ source: `generated[${String(i)}] ${f.source}`, text: f.text })),
    ),
    { source: 'test alert as the bank prints it', text: testAlertAsTheBankPrintsIt() },
    { source: 'SHORTCUT_TEST_ALERT', text: SHORTCUT_TEST_ALERT },
    ...labelled('ONE_TIME_CODE_TEXTS', ONE_TIME_CODE_TEXTS),
    ...labelled('PHONE_GAP_TEXTS', PHONE_GAP_TEXTS),
    ...labelled('PERSONAL_TEXTS', PERSONAL_TEXTS),
    ...labelled('PROMO_TEXTS', PROMO_TEXTS),
  ];
  const seen = new Set<string>();
  const entries: CorpusEntry[] = [];
  for (const { source, text } of all) {
    if (seen.has(text)) continue;
    seen.add(text);
    const matches = shortcutMatches(text);
    entries.push({ source, text, decision: decide(matches), matches });
  }
  return entries;
}

function corpusJson(manifest: Manifest): string {
  const body = { manifestVersion: manifest.version, entries: corpus() };
  return `${JSON.stringify(body, null, 2)}\n`;
}

async function readOrEmpty(relative: string): Promise<string> {
  try {
    return await readFile(repoUrl(relative), 'utf8');
  } catch {
    return '';
  }
}

async function main(): Promise<number> {
  const check = process.argv.slice(2).includes('--check');
  const raw: unknown = JSON.parse(await readFile(repoUrl(FILES.manifest), 'utf8'));
  const manifest = readManifest(raw);
  const stale = staleKeys(manifest);
  if (stale.length > 0) {
    process.stderr.write(
      `${FILES.manifest} differs from packages/core for: ${stale.join(', ')}. Rebuild the Shortcut first (docs/shortcut.md).\n`,
    );
    return 1;
  }
  const outputs = [
    { file: FILES.swift, contents: swiftSource(manifest) },
    { file: FILES.corpus, contents: corpusJson(manifest) },
  ];
  if (check) {
    const current = await Promise.all(outputs.map(async (o) => readOrEmpty(o.file)));
    const drifted = outputs.filter((o, i) => current[i] !== o.contents).map((o) => o.file);
    process.stdout.write(
      drifted.length === 0
        ? 'iOS SMS fixtures are up to date\n'
        : `out of date (run bun apps/ios/scripts/export-fixtures.ts): ${drifted.join(', ')}\n`,
    );
    return drifted.length === 0 ? 0 : 1;
  }
  await Promise.all(outputs.map(async (o) => writeFile(repoUrl(o.file), o.contents)));
  process.stdout.write(`wrote ${outputs.map((o) => o.file).join(' and ')}\n`);
  return 0;
}

if (import.meta.main) {
  // oxlint-disable-next-line node/no-top-level-await -- a CLI entrypoint, never loaded with require()
  process.exitCode = await main();
}
