// Placeholder palette, owner decides (docs/ios/DECISIONS-FOR-OWNER.md).
//
// The app's semantic colours, read from Shared/Palette.xcassets (an "any" and a "dark" value
// each). To change the palette, edit those colour sets: code names a role, never a hex value.
// Where the palette has no role, use the system's semantic colours (`.primary`, `.secondary`,
// `Color(.systemGroupedBackground)`, ...). Compiled into the app and the widget extension.
//
// Use `Color.palette.<role>`. Xcode also generates `Color.Palette.<role>` and
// `ColorResource.Palette.<role>` from the catalog (asset symbol generation); this file is built on
// those, so a renamed or deleted colour set fails the build instead of rendering clear.
import SwiftUI

extension Color {
  /// Semantic colours: `Color.palette.background`, `.foregroundStyle(Color.palette.positive)`, ...
  static let palette = NettPalette()
}

/// One property per colour set in `Shared/Palette.xcassets/Palette/`.
struct NettPalette: Sendable {
  /// Screen background.
  let background = Color(.Palette.background)
  /// Background behind grouped lists and forms.
  let groupedBackground = Color(.Palette.groupedBackground)
  /// Cards and list rows on a grouped background.
  let surface = Color(.Palette.surface)
  /// Surfaces above `surface`: sheets, popovers, a card on a card.
  let surfaceRaised = Color(.Palette.surfaceRaised)
  /// Hairlines between rows and sections.
  let separator = Color(.Palette.separator)
  /// Body text and amounts.
  let textPrimary = Color(.Palette.textPrimary)
  /// Supporting text: freshness labels, captions, counterpart labels.
  let textSecondary = Color(.Palette.textSecondary)
  /// Money in, reconciled, success.
  let positive = Color(.Palette.positive)
  /// Stale or estimated: "Counted 9 days ago", provisional numbers.
  let warning = Color(.Palette.warning)
  /// Over budget, held imports, destructive outcomes.
  let negative = Color(.Palette.negative)
}
