/**
 * The OTP filter for the iPhone Shortcut (D-023): an ICU regular expression for the Shortcuts
 * "Match Text" action. It must catch every one-time code the server drops (isOtp, both its OTP
 * and its code signals) and never a money alert, including Sampath's footer "Get protected -Do
 * not Share OTP". So a bare "OTP" is not enough: it needs a code-like neighbour. The server drops
 * OTPs too; this keeps them from ever leaving the phone.
 */
const ALTERNATIVES = [
  // OTP spelled out or abbreviated, next to the code or the words around it.
  String.raw`one[\s-]*time[\s-]*(pass|pin|code)`,
  String.raw`verification[\s-]*code`,
  String.raw`pass[\s-]?code`,
  String.raw`o\.t\.p`,
  String.raw`otp\s*[:#]?\s*\d`,
  String.raw`(following|your)\s+otp`,
  String.raw`otp\s*(is|:)`,
  String.raw`otp\s+at\s+merchant`,
  // One-time codes that never say OTP.
  String.raw`(authenti(cation|cate)|security|secure|log[\s-]?in|sign[\s-]?in|access|confirmation)[\s-]*(code|pin|password)`,
  String.raw`\bis\s+your\b[^.\n]{0,30}\b(code|pin|password)\b`,
  String.raw`(share|disclose|reveal|give)\s+(this|the|your)\s+(code|pin)\b`,
  String.raw`\btan\b\W{0,3}\d{4,8}\b`,
] as const;

export const SHORTCUT_OTP_PATTERN = `(?i)(${ALTERNATIVES.join('|')})`;

/** The same pattern as a JavaScript RegExp (JS has no inline (?i) flag, so it becomes the `i` flag). */
export function shortcutOtpRegExp(): RegExp {
  return new RegExp(SHORTCUT_OTP_PATTERN.replace(/^\(\?i\)/u, ''), 'iu');
}
