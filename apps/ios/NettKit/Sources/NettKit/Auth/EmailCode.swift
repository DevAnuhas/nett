import Foundation

/// The 6-digit code in a sign-in email (GoTrue's `mailer_otp_length`, docs/DECISIONS.md D-046).
public enum EmailCode {
  public static let length = 6
  /// A code works for 15 minutes (`mailer_otp_exp`), as the email says.
  public static let lifetime: TimeInterval = 15 * 60

  /// What the code field keeps of what was typed, pasted or autofilled: its digits, at most six.
  /// "123 456", "123-456" and "Your code: 123456" all become "123456". Digits of other scripts
  /// (an Arabic or Devanagari keypad) count as the same digit; everything else is dropped.
  public static func normalized(_ raw: String) -> String {
    var code = ""
    for scalar in raw.unicodeScalars where code.count < length {
      guard scalar.properties.numericType == .decimal, let value = scalar.properties.numericValue,
        let digit = Int(exactly: value), (0...9).contains(digit)
      else { continue }
      code += String(digit)
    }
    return code
  }

  /// Exactly six ASCII digits: the moment the code is checked (and the field submits itself).
  public static func isComplete(_ code: String) -> Bool {
    code.count == length && code.unicodeScalars.allSatisfy { ("0"..."9").contains($0) }
  }

  /// A code sent at `sentAt` has expired by `now`.
  public static func hasExpired(sentAt: Date, now: Date) -> Bool {
    now.timeIntervalSince(sentAt) > lifetime
  }
}
