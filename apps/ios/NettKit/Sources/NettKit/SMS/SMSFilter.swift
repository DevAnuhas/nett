import Foundation

/// What the phone does with a text before anything leaves it (D-023, D-047).
public enum SMSDecision: String, Sendable, Equatable, CaseIterable, Codable {
  case send
  /// A one-time code: never sent ("One-time code, nothing sent").
  case stopOTP = "stop_otp"
  /// Not a bank alert: never sent ("Not a bank alert, nothing sent").
  case stopNotAlert = "stop_not_alert"
}

/// What each Match Text step found (packages/core/src/parsers/shortcut.ts `ShortcutMatches`).
public struct SMSMatches: Sendable, Equatable, Decodable {
  /// visible mentions a one-time code
  public var otp: Bool
  /// visible is a money-moved alert
  public var money: Bool
  /// checked (footers removed) still has something code-like
  public var codeLeft: Bool
  /// visible matches a bank alert signature
  public var alert: Bool

  public init(otp: Bool, money: Bool, codeLeft: Bool, alert: Bool) {
    self.otp = otp
    self.money = money
    self.codeLeft = codeLeft
    self.alert = alert
  }

  /// Steps 3 and 4 (core's `decide`).
  public var decision: SMSDecision {
    if otp && !(money && !codeLeft) { return .stopOTP }
    return alert ? .send : .stopNotAlert
  }
}

/// The shipped Shortcut's decision, on the phone (docs/ios/ARCHITECTURE.md §5.1), with the exact
/// `shortcut/manifest.json` patterns run through `NSRegularExpression` (ICU, as Shortcuts does):
///
/// 1. `visible` = the text without `invisible`; `checked` = `visible` with `footer` → " ".
/// 2. `otp` matches `visible` → stop, unless `moneyAlert` matches `visible` and `codeLeft` does
///    not match `checked`.
/// 3. `alert` does not match `visible` → stop. Otherwise send.
///
/// The server's `isOtp` stays the backstop (no NFKC here, like the Shortcut).
public enum SMSFilter {
  public static func decide(_ text: String) -> SMSDecision {
    matches(text).decision
  }

  public static func matches(_ text: String) -> SMSMatches {
    let compiled = Compiled.shared
    let visible = compiled.invisible.replacingAll(in: text, with: "")
    let checked = compiled.footer.replacingAll(in: visible, with: " ")
    return SMSMatches(
      otp: compiled.otp.matches(visible),
      money: compiled.moneyAlert.matches(visible),
      codeLeft: compiled.codeLeft.matches(checked),
      alert: compiled.alert.matches(visible))
  }

  /// The patterns compiled once. They are constants checked by tests, so failing to compile one
  /// is a programming error, not a runtime condition.
  struct Compiled: Sendable {
    let invisible: Pattern
    let footer: Pattern
    let otp: Pattern
    let moneyAlert: Pattern
    let codeLeft: Pattern
    let alert: Pattern

    static let shared = Compiled()

    private init() {
      invisible = Pattern(SMSPatterns.invisible)
      footer = Pattern(SMSPatterns.footer)
      otp = Pattern(SMSPatterns.otp)
      moneyAlert = Pattern(SMSPatterns.moneyAlert)
      codeLeft = Pattern(SMSPatterns.codeLeft)
      alert = Pattern(SMSPatterns.alert)
    }
  }

  /// One ICU pattern. The `(?i)` prefix is ICU's own inline flag: no options are added.
  struct Pattern: Sendable {
    let expression: NSRegularExpression

    init(_ source: String) {
      do {
        expression = try NSRegularExpression(pattern: source)
      } catch {
        preconditionFailure("ICU refuses a Shortcut pattern: \(error)")
      }
    }

    func matches(_ text: String) -> Bool {
      expression.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) != nil
    }

    /// Replace Text: every match, with a literal template (escaped, so `$` stays a dollar).
    func replacingAll(in text: String, with replacement: String) -> String {
      expression.stringByReplacingMatches(
        in: text, range: NSRange(text.startIndex..., in: text),
        withTemplate: NSRegularExpression.escapedTemplate(for: replacement))
    }
  }
}
