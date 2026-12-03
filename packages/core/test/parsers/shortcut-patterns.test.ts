/**
 * The iPhone Shortcut's patterns stay in step with the parsers (parsers/shortcut.ts):
 *
 * - every alert type a parser can return has a content signature and at least one fixture
 * - every alert fixture matches its own signature and the combined alert pattern, never the OTP one
 * - every OTP fixture matches the OTP pattern
 * - personal messages and non-bank promos match neither
 * - every pattern is in the ICU/JavaScript subset the Shortcuts app and this repo agree on
 *
 * A new alert type in a parser without a signature fails here (and in the type check).
 */
import { assert, constantFrom, integer, property, record, stringMatching } from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  ONE_TIME_CODE_TEXTS,
  PERSONAL_TEXTS,
  PROMO_TEXTS,
  SHORTCUT_LENIENT_ALERTS,
} from '../../src/parsers/fixtures/shortcut.ts';
import { PARSERS, getParser, isOtp } from '../../src/parsers/index.ts';
import {
  SHORTCUT_ALERT_PATTERN,
  SHORTCUT_OTP_PATTERN,
  SHORTCUT_TEST_ALERT,
  alertSignatures,
  icuSubsetProblems,
  isShortcutTestAlert,
  isSmsAlertType,
  shortcutRegExp,
} from '../../src/parsers/shortcut.ts';
import type { ParsedSms } from '../../src/types.ts';
import { FIXTURES, renderAlerts, testAlertAsTheBankPrintsIt } from './shortcut-corpus.ts';
import type { AlertSpec, Fixture } from './shortcut-corpus.ts';

const RECEIVED_AT = '2026-12-01T21:00:00+05:30';
const TIME_ZONE = 'Asia/Colombo';

const alertPattern = shortcutRegExp(SHORTCUT_ALERT_PATTERN);
const otpPattern = shortcutRegExp(SHORTCUT_OTP_PATTERN);

function parse(f: Fixture): ParsedSms {
  const parser = getParser(f.bankCode);
  if (parser === null) throw new Error(`no parser ${f.bankCode}`);
  const sender = parser.smsSenders[0] ?? '';
  return parser.parseSms({
    text: f.text,
    sender,
    receivedAt: f.receivedAt ?? RECEIVED_AT,
    timeZone: TIME_ZONE,
  });
}

/** The signatures one bank declares for one alert type. */
function signaturesOf(bankCode: string, type: string): RegExp[] {
  return alertSignatures()
    .filter((s) => s.bankCode === bankCode && s.type === type)
    .map((s) => new RegExp(s.signature, 'iu'));
}

/** Why an alert fixture is out of step with the patterns, or null. */
function alertProblem(f: Fixture, type: string): string | null {
  const own = signaturesOf(f.bankCode, type);
  if (own.length === 0) return `${f.bankCode} has no signature for ${type}`;
  if (!own.some((r) => r.test(f.text))) return `does not match the ${f.bankCode} ${type} signature`;
  if (!alertPattern.test(f.text)) return 'does not match the combined alert pattern';
  if (otpPattern.test(f.text)) return 'matches the OTP pattern';
  return null;
}

/** Declared alert types without a signature, or without any fixture that parses to them. */
function coverageGaps(alerts: readonly { f: Fixture; type: string }[]): string[] {
  return PARSERS.flatMap((p) =>
    Object.entries(p.smsAlertSignatures).flatMap(([type, signatures]) => {
      if ((signatures ?? []).length === 0) return [`${p.bankCode}.${type}: no signature`];
      const fixtures = alerts.filter((a) => a.f.bankCode === p.bankCode && a.type === type);
      return fixtures.length === 0 ? [`${p.bankCode}.${type}: no fixture`] : [];
    }),
  );
}

/** `alertProblem` as a list, labelled with the fixture. */
function alertProblems(f: Fixture, type: string): string[] {
  const why = alertProblem(f, type);
  return why === null ? [] : [`${f.source} (${type}): ${why} | ${f.text}`];
}

/** Rendered alerts that parse as alerts but fall outside the patterns. */
function generatedProblems(spec: AlertSpec): string[] {
  return renderAlerts(spec).flatMap((f) => {
    const { type } = parse(f);
    return isSmsAlertType(type) ? alertProblems(f, type) : [];
  });
}

describe('the Shortcut patterns and the parsers', () => {
  const parsed = FIXTURES.map((f) => ({ f, type: parse(f).type }));
  const alerts = parsed.filter((p) => isSmsAlertType(p.type));

  it('has a real corpus: every lenient variant is an alert its parser reads', () => {
    expect(alerts.length).toBeGreaterThan(150);
    const lenient = parsed.filter((p) => SHORTCUT_LENIENT_ALERTS.includes(p.f));
    const unread = lenient.filter((p) => !isSmsAlertType(p.type));
    expect(unread.map((p) => `${p.f.source}: ${p.type}`)).toStrictEqual([]);
  });

  it('gives every alert type a parser can return at least one signature and one fixture', () => {
    expect(coverageGaps(alerts)).toStrictEqual([]);
  });

  it('matches every alert fixture with its own signature and the combined pattern, never the OTP one', () => {
    expect(alerts.flatMap(({ f, type }) => alertProblems(f, type))).toStrictEqual([]);
  });

  it('matches every OTP fixture and every one-time code family with the OTP pattern', () => {
    const otps = parsed.filter((p) => p.type === 'otp').map((p) => p.f.text);
    expect(otps.length).toBeGreaterThanOrEqual(2);
    expect([...otps, ...ONE_TIME_CODE_TEXTS].filter((text) => !otpPattern.test(text))).toStrictEqual([]);
    expect(ONE_TIME_CODE_TEXTS.filter((text) => !isOtp(text))).toStrictEqual([]);
  });

  it('matches no personal message and no non-bank promo with either pattern', () => {
    const others = [...PERSONAL_TEXTS, ...PROMO_TEXTS];
    expect({
      alert: others.filter((text) => alertPattern.test(text)),
      otp: others.filter((text) => otpPattern.test(text)),
    }).toStrictEqual({ alert: [], otp: [] });
  });

  it('keeps every builder-rendered alert inside the patterns', () => {
    const descriptor = stringMatching(/^[A-Z][A-Z0-9 .*&'/-]{2,30}[A-Z0-9]$/u);
    const at = record({
      year: constantFrom(2026, 2027),
      month: integer({ min: 1, max: 12 }),
      day: integer({ min: 1, max: 28 }),
      hour: integer({ min: 0, max: 23 }),
      minute: integer({ min: 0, max: 59 }),
      second: integer({ min: 0, max: 59 }),
    });
    const amount = integer({ min: 1, max: 99_999_999 });
    const last4 = stringMatching(/^[0-9]{4}$/u);
    const specs = record({ descriptor, at, amount, last4 });
    assert(
      property(specs, (spec) => {
        expect(generatedProblems(spec)).toStrictEqual([]);
      }),
      { numRuns: 200 },
    );
  });

  it('lets the test alert through the phone and recognises nothing else as a test', () => {
    expect({
      alert: alertPattern.test(SHORTCUT_TEST_ALERT),
      otp: otpPattern.test(SHORTCUT_TEST_ALERT),
      marked: isShortcutTestAlert(SHORTCUT_TEST_ALERT),
      sameAsBank: SHORTCUT_TEST_ALERT === testAlertAsTheBankPrintsIt(),
    }).toStrictEqual({ alert: true, otp: false, marked: true, sameAsBank: true });
    const everythingElse = [
      ...FIXTURES.map((f) => f.text),
      ...PERSONAL_TEXTS,
      ...PROMO_TEXTS,
      ...ONE_TIME_CODE_TEXTS,
    ];
    expect(everythingElse.filter((text) => isShortcutTestAlert(text))).toStrictEqual([]);
    expect(
      ['nett-test', 'x NETT-TEST.', 'NETT-TESTS', 'MYNETT-TEST', 'NETT-TEST-2'].map((t) =>
        isShortcutTestAlert(t),
      ),
    ).toStrictEqual([true, true, false, false, false]);
  });

  it('writes every pattern in the subset ICU and JavaScript agree on', () => {
    const patterns = [
      SHORTCUT_OTP_PATTERN,
      SHORTCUT_ALERT_PATTERN,
      ...alertSignatures().map((s) => s.signature),
    ];
    const problems = patterns.flatMap((p) => icuSubsetProblems(p).map((why) => `${p}: ${why}`));
    expect(problems).toStrictEqual([]);
    expect([SHORTCUT_OTP_PATTERN, SHORTCUT_ALERT_PATTERN].every((p) => p.startsWith('(?i)('))).toBe(true);
  });

  it('flags what ICU and JavaScript read differently', () => {
    expect(
      [
        String.raw`(?<=a)b`,
        String.raw`(?<!a)b`,
        String.raw`(?<name>a)`,
        String.raw`\p{L}`,
        String.raw`(?>ab)`,
        String.raw`a++`,
        String.raw`\Aab\z`,
        String.raw`[[:alpha:]]`,
        String.raw`[a[b]]`,
        String.raw`[a-z&&[^aeiou]]`,
        String.raw`(?m)^a`,
        String.raw`a(?i)b`,
      ].map((p) => icuSubsetProblems(p).length > 0),
    ).toStrictEqual(Array.from({ length: 12 }, () => true));
    expect(icuSubsetProblems(String.raw`(?i)(a[0-9]{2,}\s+b|c[^.\n]*?d)`)).toStrictEqual([]);
  });
});
