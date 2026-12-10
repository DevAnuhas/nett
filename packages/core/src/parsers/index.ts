/**
 * Bank parser plug-in registry. Adding a bank = adding `banks/<code>/` (parser + fixtures + tests)
 * and one line in PARSERS. Owner: parsers builder. Contract: docs/ARCHITECTURE.md §4.
 */
import type { BankParser, ParsedSms, SmsInput } from '../types.ts';
import { combank } from './banks/combank/index.ts';
import { sampath } from './banks/sampath/index.ts';
import { isOtp } from './otp.ts';
import { normalizeSender, UNKNOWN_SENDER } from '../sender.ts';

/** Registered plug-ins. Order matters only for statement sniffing (first match wins). */
export const PARSERS: readonly BankParser[] = [combank, sampath];

export function getParser(bankCode: string): BankParser | null {
  return PARSERS.find((p) => p.bankCode === bankCode) ?? null;
}

/** Every sender id any registered bank uses (Shortcut filter suggestions + server allow-list). */
export function knownSenders(): string[] {
  return PARSERS.flatMap((p) => [...p.smsSenders]);
}

/** The plug-in whose bank sends from this sender, compared in normalizeSender's one form (D-132). */
export function parserForSender(sender: string): BankParser | null {
  const s = normalizeSender(sender);
  if (s === UNKNOWN_SENDER) return null;
  return PARSERS.find((p) => p.smsSenders.some((x) => normalizeSender(x) === s)) ?? null;
}

/**
 * True for one-time-password messages. Checked on the phone (Shortcut) AND on the server before
 * anything is stored. Must err on the side of dropping. Implementation and the single documented
 * exception (Sampath's "Do not Share OTP" footer on debit alerts) live in ./otp.ts.
 */
export { isOtp } from './otp.ts';
export { MAX_CLOCK_SKEW_MS } from './shared/sms.ts';

/** Routes an SMS to its bank's parser by sender. OTPs short-circuit before any parsing. */
export function parseSms(input: SmsInput): { bankCode: string | null; parsed: ParsedSms } {
  if (isOtp(input.text)) return { bankCode: null, parsed: { type: 'otp' } };
  const parser = parserForSender(input.sender);
  if (!parser) return { bankCode: null, parsed: { type: 'unrecognised' } };
  return { bankCode: parser.bankCode, parsed: parser.parseSms(input) };
}

/** Finds the plug-in that recognises a statement file. */
export function detectStatementParser(fileName: string, bytes: Uint8Array): BankParser | null {
  return PARSERS.find((p) => p.sniffStatement(fileName, bytes)) ?? null;
}

/**
 * Normalised merchant key: upper-case, collapsed spaces, trailing country code / city / terminal
 * id / reference removed, card-scheme noise stripped. Used for matching and rules.
 * e.g. 'SAMPLE CAFE COLOMBO 05 LK' -> 'SAMPLE CAFE', 'EXAMPLEHOST.COM* AB12CD +100****0000 US' -> 'EXAMPLEHOST.COM'
 * Implemented by the parsers builder; must be shared by all banks.
 */
export { normalizeMerchant } from './merchant.ts';
