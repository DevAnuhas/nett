/**
 * Runs the Shortcut's steps over the shared corpus twice, in JavaScript and in ICU (macOS
 * NSRegularExpression through JXA, the engine behind Shortcuts' Match Text and Replace Text), and
 * fails on any disagreement:
 *
 *   - every pattern (and every bank signature) matches the same texts in both engines
 *   - the whole decision (remove invisible characters, remove footers, OTP stop, alert stop) is
 *     the same in both engines
 *   - in ICU too, the phone stops every text the server's isOtp drops
 *
 * macOS only; the sync test (packages/core/test/parsers/shortcut-patterns.test.ts) checks the
 * JavaScript side and the shared subset on every platform.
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
  PHONE_GAP_TEXTS,
  PROMO_TEXTS,
  SHORTCUT_LENIENT_ALERTS,
} from '../../packages/core/src/parsers/fixtures/shortcut.ts';
import { isOtp } from '../../packages/core/src/parsers/otp.ts';
import {
  SHORTCUT_PATTERNS,
  SHORTCUT_TEST_ALERT,
  alertSignatures,
  decide,
  shortcutDecision,
  shortcutRegExp,
} from '../../packages/core/src/parsers/shortcut.ts';
import type { ShortcutMatches } from '../../packages/core/src/parsers/shortcut.ts';
import demo from '../../packages/core/test/fixtures/scenarios/demo-3-months/sms.json';
import { run } from './run.ts';

/**
 * JXA, given {patterns, steps, texts} in the file argv[0]:
 *   matches: for each pattern, whether it matches each raw text;
 *   steps:   for each text, the shortcut's steps 1-4 (visible, checked, then the four matches).
 */
const JXA = `
ObjC.import('Foundation');
function regex(p) {
  const re = $.NSRegularExpression.regularExpressionWithPatternOptionsError(p, 0, null);
  if (re.isNil()) throw new Error('ICU rejects ' + p);
  return re;
}
function range(t) { return $.NSMakeRange(0, $(t).length); }
function test(re, t) { return re.numberOfMatchesInStringOptionsRange(t, 0, range(t)) > 0; }
function replace(re, t, w) { return re.stringByReplacingMatchesInStringOptionsRangeWithTemplate(t, 0, range(t), w).js; }
function run(argv) {
  const input = JSON.parse($.NSString.stringWithContentsOfFileEncodingError(argv[0], $.NSUTF8StringEncoding, null).js);
  const matches = input.patterns.map((p) => { const re = regex(p); return input.texts.map((t) => test(re, t)); });
  const s = input.steps;
  const [invisible, footer, otp, money, codeLeft, alert] = [s.invisible, s.footer, s.otp, s.moneyAlert, s.codeLeft, s.alert].map(regex);
  const steps = input.texts.map((t) => {
    const visible = replace(invisible, t, '');
    const checked = replace(footer, visible, ' ');
    return { otp: test(otp, visible), money: test(money, visible), codeLeft: test(codeLeft, checked), alert: test(alert, visible) };
  });
  return JSON.stringify({ matches, steps });
}`;

interface IcuResult {
  matches: boolean[][];
  steps: ShortcutMatches[];
}

function isIcuResult(value: unknown): value is IcuResult {
  return (
    typeof value === 'object' &&
    value !== null &&
    Array.isArray(Reflect.get(value, 'matches')) &&
    Array.isArray(Reflect.get(value, 'steps'))
  );
}

async function inIcu(patterns: readonly string[], texts: readonly string[]): Promise<IcuResult> {
  const dir = await mkdtemp(path.join(tmpdir(), 'nett-icu-'));
  try {
    const file = path.join(dir, 'input.json');
    await writeFile(file, JSON.stringify({ patterns, steps: SHORTCUT_PATTERNS, texts }));
    const parsed: unknown = JSON.parse(await run('osascript', ['-l', 'JavaScript', '-e', JXA, file]));
    if (!isIcuResult(parsed)) throw new TypeError('unexpected osascript output');
    return parsed;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function corpus(): string[] {
  return [
    ...Object.values(COMBANK_SAMPLES),
    ...Object.values(SAMPATH_SAMPLES),
    ...SHORTCUT_LENIENT_ALERTS.map((a) => a.text),
    ...demo.map((m) => m.text),
    ...ONE_TIME_CODE_TEXTS,
    ...PHONE_GAP_TEXTS,
    ...PERSONAL_TEXTS,
    ...PROMO_TEXTS,
    SHORTCUT_TEST_ALERT,
  ];
}

const GAPS: ReadonlySet<string> = new Set(PHONE_GAP_TEXTS);

function show(text: string): string {
  return JSON.stringify(text.length > 70 ? `${text.slice(0, 70)}…` : text);
}

async function main(): Promise<number> {
  const { invisible: _steps1, ...matched } = SHORTCUT_PATTERNS;
  const patterns = [...Object.values(matched), ...alertSignatures().map((s) => `(?i)${s.signature}`)];
  const texts = corpus();
  const icu = await inIcu(patterns, texts);
  const problems: string[] = [];
  for (const [i, pattern] of patterns.entries()) {
    const js = shortcutRegExp(pattern);
    for (const [j, text] of texts.entries()) {
      const inIcuToo = icu.matches[i]?.[j] === true;
      if (js.test(text) !== inIcuToo) {
        problems.push(`${pattern.slice(0, 40)}… on ${show(text)}: JS ${!inIcuToo}, ICU ${inIcuToo}`);
      }
    }
  }
  for (const [j, text] of texts.entries()) {
    const steps = icu.steps[j];
    const icuDecision = steps === undefined ? 'missing' : decide(steps);
    const jsDecision = shortcutDecision(text);
    if (icuDecision !== jsDecision) {
      problems.push(`decision on ${show(text)}: JS ${jsDecision}, ICU ${icuDecision}`);
    }
    // The documented gaps (no NFKC on the phone) are sent on purpose; the server drops them.
    if (isOtp(text) && icuDecision === 'send' && !GAPS.has(text)) {
      problems.push(`ICU sends an OTP the server drops: ${show(text)}`);
    }
  }
  const sent = texts.filter((_, j) => icu.steps[j] !== undefined && decide(icu.steps[j]) === 'send').length;
  process.stdout.write(
    `${patterns.length} patterns and the full decision on ${texts.length} texts in ICU and JavaScript: `,
  );
  process.stdout.write(
    problems.length === 0
      ? `identical; ${sent} sent, ${texts.length - sent} stopped; every OTP the server drops is stopped, but for ${GAPS.size} documented NFKC gap\n`
      : `${problems.length} problems\n${problems.join('\n')}\n`,
  );
  return problems.length === 0 ? 0 : 1;
}

// oxlint-disable-next-line node/no-top-level-await -- a CLI entrypoint, never loaded with require()
process.exitCode = await main();
