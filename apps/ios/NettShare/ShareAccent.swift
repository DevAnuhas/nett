// The share extension's accent and primary button. This target compiles neither `Shared/` nor its
// colour sets, so it takes the values from NettKit's `AccentRole`, which `AccentContrastTests`
// keeps equal to the app's `Accent`, `AccentColor` and `OnAccent` colour sets.
import NettKit
import SwiftUI

extension Color {
  /// The app's accent: #187A42 light, mint #86E3A8 dark. The tint of the share sheet.
  static let shareAccent = Color(uiColor: AccentRole.accent.uiColor)
}

extension ButtonStyle where Self == PrimaryButtonStyle {
  /// The app's primary button: the accent fill with the label and spinner in on-accent (white in
  /// light mode, #06130C on mint in dark mode).
  static var nettPrimary: PrimaryButtonStyle {
    PrimaryButtonStyle(fill: .shareAccent, onFill: Color(uiColor: AccentRole.onAccent.uiColor))
  }
}
