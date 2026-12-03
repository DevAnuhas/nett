/**
 * Runs the Shortcut's patterns over the shared corpus twice, in JavaScript and in ICU (macOS
 * NSRegularExpression through JXA, the engine behind the Shortcuts "Match Text" action), and fails
 * on any disagreement. macOS only; the sync test (packages/core/test/parsers/shortcut-patterns
 * .test.ts) keeps the patterns inside the shared subset on every platform.
 *
 * Usage: bun scripts/shortcut/check-icu.ts
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { COMBANK_SAMPLES } from '../../packages/core/src/parsers/banks/combank/fixtures/sms.ts';
import { SAMPATH_SAMPLES } from '../../packages/core/src/parsers/banks/sampath/fixtures/sms.ts';
import {
  ONE_TIME_CODE_TEXTS,
  PERSONAL_TEXTS,
  PROMO_TEXTS,
  SHORTCUT_LENIENT_ALERTS,
} from '../../packages/core/src/parsers/fixtures/shortcut.ts';
import {
  SHORTCUT_ALERT_PATTERN,
  SHORTCUT_OTP_PATTERN,
  SHORTCUT_TEST_ALERT,
  alertSignatures,
  shortcutRegExp,
} from '../../packages/core/src/parsers/shortcut.ts';
import demo from '../../packages/core/test/fixtures/scenarios/demo-3-months/sms.json';
import { run } from './run.ts';

/** JXA: reads {patterns, texts} from the file in argv[0], prints matches[pattern][text] as JSON. */
const JXA = `
ObjC.import('Foundation');
function run(argv) {
  const json = $.NSString.stringWithContentsOfFileEncodingError(argv[0], $.NSUTF8StringEncoding, null).js;
  const input = JSON.parse(json);
  return JSON.stringify(input.patterns.map((p) => {
    const re = $.NSRegularExpression.regularExpressionWithPatternOptionsError(p, 0, null);
    if (re.isNil()) return null;
    return input.texts.map((t) => re.numberOfMatchesInStringOptionsRange(t, 0, $.NSMakeRange(0, $(t).length)) > 0);
  }));
}`;

async function icuMatches(
  patterns: readonly string[],
  texts: readonly string[],
): Promise<(boolean[] | null)[]> {
  const dir = await mkdtemp(path.join(tmpdir(), 'nett-icu-'));
  try {
    const file = path.join(dir, 'input.json');
    await writeFile(file, JSON.stringify({ patterns, texts }));
    const stdout = await run('osascript', ['-l', 'JavaScript', '-e', JXA, file]);
    const parsed: unknown = JSON.parse(stdout);
    if (!Array.isArray(parsed)) throw new TypeError('unexpected osascript output');
    return parsed.map((row: unknown) => (Array.isArray(row) ? row.map((v: unknown) => v === true) : null));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function main(): Promise<number> {
  const patterns = [
    SHORTCUT_OTP_PATTERN,
    SHORTCUT_ALERT_PATTERN,
    ...alertSignatures().map((s) => `(?i)${s.signature}`),
  ];
  const texts = [
    ...Object.values(COMBANK_SAMPLES),
    ...Object.values(SAMPATH_SAMPLES),
    ...SHORTCUT_LENIENT_ALERTS.map((a) => a.text),
    ...demo.map((m) => m.text),
    ...ONE_TIME_CODE_TEXTS,
    ...PERSONAL_TEXTS,
    ...PROMO_TEXTS,
    SHORTCUT_TEST_ALERT,
  ];
  const icu = await icuMatches(patterns, texts);
  const problems: string[] = [];
  for (const [i, pattern] of patterns.entries()) {
    const row = icu[i];
    if (row === null || row === undefined) {
      problems.push(`ICU rejects ${pattern}`);
      continue;
    }
    const js = shortcutRegExp(pattern);
    for (const [j, text] of texts.entries()) {
      const inIcu = row[j] === true;
      if (js.test(text) !== inIcu) {
        problems.push(`${pattern} on ${JSON.stringify(text)}: JS ${!inIcu}, ICU ${inIcu}`);
      }
    }
  }
  process.stdout.write(`${patterns.length} patterns x ${texts.length} texts in ICU and JavaScript: `);
  process.stdout.write(
    problems.length === 0 ? 'identical\n' : `${problems.length} differences\n${problems.join('\n')}\n`,
  );
  return problems.length === 0 ? 0 : 1;
}

// oxlint-disable-next-line node/no-top-level-await -- a CLI entrypoint, never loaded with require()
process.exitCode = await main();
