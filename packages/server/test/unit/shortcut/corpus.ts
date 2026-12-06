/** Every text the Shortcut tests run: alerts, one-time codes, the documented gaps and the rest. */
import { COMBANK_SAMPLES } from '@nett/core/parsers/banks/combank/fixtures/sms.ts';
import { SAMPATH_SAMPLES } from '@nett/core/parsers/banks/sampath/fixtures/sms.ts';
import {
  ONE_TIME_CODE_TEXTS,
  PERSONAL_TEXTS,
  PHONE_GAP_TEXTS,
  PROMO_TEXTS,
  SHORTCUT_LENIENT_ALERTS,
} from '@nett/core/parsers/fixtures/shortcut.ts';
import { SHORTCUT_TEST_ALERT } from '@nett/core/parsers/shortcut.ts';
import demo from '../../../../core/test/fixtures/scenarios/demo-3-months/sms.json';

export const SHORTCUT_CORPUS: readonly string[] = [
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

/** One-time codes the phone cannot see (no NFKC there); the server drops them. */
export const PHONE_GAPS: ReadonlySet<string> = new Set(PHONE_GAP_TEXTS);
