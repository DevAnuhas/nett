import Foundation

/// The rules the app's view code must follow so no accent-filled control draws white on mint and
/// no button changes size while it works. `ButtonSourceScanTests` runs them over every Swift file
/// of the app, the widgets, the share extension and `Shared/`.
enum ButtonSourceRules {
  struct Violation: CustomStringConvertible, Equatable {
    let path: String
    let line: Int
    let rule: String

    var description: String { "\(path):\(line): \(rule)" }
  }

  /// A white foreground that is allowed: the file and a snippet of its line.
  struct Allowed: Equatable {
    let path: String
    let snippet: String
  }

  /// InstitutionLogo's plate is white in both appearances: a bank's or wallet's logo is drawn for a
  /// white background (it is the tile, not text on the accent).
  static let allowedWhite = [Allowed(path: "Nett/Components/InstitutionLogo.swift", snippet: "plate: Color.white,")]

  static let prominent =
    "a prominent system style draws its label white on the accent (1.5:1 on mint): use PrimaryButton or .buttonStyle(.nettPrimary)"
  static let prominentToolbar =
    "iOS 26 draws a confirmation action as a prominent glass button, white on the accent: use .primaryAction"
  static let white = "white is not a palette colour; on the accent use Color.palette.onAccent"
  static let spinner =
    "a ProgressView inside a styled button changes its size: use WorkingLabel with .buttonWork(.working(when:))"
  static let swipe =
    "iOS draws swipe-action labels white, 1.5:1 on mint: tint swipe actions with Color.palette.swipeAccent"
  static let destructiveTone =
    "iOS draws a destructive title red but a list tints its icon and spinner mint: add .actionTone(.destructive) (owner rule: a red label's icon is the same red)"

  /// Containers that already colour a destructive action as one (title and icon red together), so
  /// `.actionTone` is not needed inside them.
  static let nativeDestructive = #"\.swipeActions\b|\.contextMenu\b|\.confirmationDialog\b|\.alert\b|(?<![A-Za-z0-9_.])Menu(?=\s*[({])"#

  /// Styles whose buttons must show work through `WorkingLabel`, never a hand-rolled spinner.
  static let styledButton = #"\.nettPrimary\b|PrimaryButtonStyle\(|\.bordered\b|\.borderedProminent\b|\.glass(Prominent)?\b"#

  static func violations(in source: SwiftSource, allowedWhite: [Allowed] = allowedWhite) -> [Violation] {
    func at(_ line: Int, _ rule: String) -> Violation { Violation(path: source.path, line: line, rule: rule) }
    var found: [Violation] = []

    for match in source.matches(#"\.(borderedProminent|glassProminent)\b|\b(BorderedProminent|GlassProminent)ButtonStyle\b"#) {
      found.append(at(source.line(at: match.lowerBound), prominent))
    }
    for match in source.matches(#"\.confirmationAction\b|\brole:\s*\.confirm\b"#) {
      found.append(at(source.line(at: match.lowerBound), prominentToolbar))
    }
    for match in source.matches(#"\.white\b"#) {
      let line = source.line(at: match.lowerBound)
      let text = source.lineText(line)
      let allowed = allowedWhite.contains { $0.path == source.path && text.contains($0.snippet) }
      if !allowed { found.append(at(line, white)) }
    }
    for button in source.buttonCalls
    where button.call.range(of: #"\bProgressView\b"#, options: .regularExpression) != nil
      && button.modifiers.range(of: styledButton, options: .regularExpression) != nil
    {
      found.append(at(button.line, spinner))
    }
    for action in source.swipeActions where action.content.contains("palette.accent") {
      found.append(at(action.line, swipe))
    }
    let native = source.spans(of: nativeDestructive)
    for button in source.buttonCalls
    where button.call.range(of: #"\brole:\s*\.destructive\b"#, options: .regularExpression) != nil
      && !native.contains(where: { $0.contains(button.offset) })
      && !(button.call + button.modifiers).contains(".actionTone(.destructive)")
    {
      found.append(at(button.line, destructiveTone))
    }
    return found
  }
}
