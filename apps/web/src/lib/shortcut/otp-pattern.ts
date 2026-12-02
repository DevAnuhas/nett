/**
 * The OTP filter for the iPhone Shortcut (D-023): an ICU regular expression for the Shortcuts
 * "Match Text" action. It must catch every OTP message and never a money alert, including
 * Sampath's footer "Get protected -Do not Share OTP". The server also drops OTPs (isOtp); this
 * one keeps them from ever leaving the phone.
 */
export const SHORTCUT_OTP_PATTERN = String.raw`(?i)(one[\s-]*time[\s-]*pass|verification\s*code|following\s+otp|your\s+otp|otp\s*(is|:)|otp\s+at\s+merchant)`;

/** The same pattern as a JavaScript RegExp (JS has no inline (?i) flag, so it becomes the `i` flag). */
export function shortcutOtpRegExp(): RegExp {
  return new RegExp(SHORTCUT_OTP_PATTERN.replace(/^\(\?i\)/u, ''), 'iu');
}
