// The "Deep forest" palette: owner's choice, 4 Dec 2026 (docs/ios/DECISIONS-FOR-OWNER.md).
//
// Semantic colours. Dark mode = the owner's values in Shared/Palette.xcassets/Palette/. Light mode
// stays the iOS system colours, resolved live below (UIColor dynamic provider) so they follow
// Increase Contrast and future iOS changes. The colour sets' light ("any") appearances reference
// the same system colours, but actool bakes those to the SDK's values at build time, so they are
// only the fallback for code that reads an asset directly. To restyle dark mode, edit the colour
// sets; code names a role, never a hex value. Compiled into the app and the widget extension.
//
// Status roles (`moneyIn`, `warning`, `danger`) come from NettKit's `StatusRole` (system colours in
// dark mode, AA light values, proposed). The light-mode accent is #187A42 (owner's decision C2,
// 4 Dec 2026: white on it is 5.4:1). NettKit's `AccentRole` holds the same accent values for the
// share extension, which has no palette; `AccentContrastTests` keeps them equal to the colour sets.
//
// Use `Color.palette.<role>`, not the generated `Color.Palette.<role>` (Xcode's asset symbols,
// which carry the baked light values). This file is built on `ColorResource.Palette.<role>`, so a
// renamed or deleted colour set fails the build instead of rendering clear.
import NettKit
import SwiftUI
import UIKit

extension Color {
  /// Semantic colours: `Color.palette.page`, `.foregroundStyle(Color.palette.textMuted)`, ...
  static let palette = NettPalette()
}

/// One property per colour set in `Shared/Palette.xcassets/Palette/`.
struct NettPalette: Sendable {
  /// Screen background. Dark #070C0A; light = systemGroupedBackground.
  let page = Self.role(dark: .Palette.page, light: .systemGroupedBackground)
  /// Cards and list rows on `page`. Dark #0E1512; light = secondarySystemGroupedBackground.
  let card = Self.role(dark: .Palette.card, light: .secondarySystemGroupedBackground)
  /// Surfaces above `card`: sheets, popovers, a card on a card. Dark #141D19; light =
  /// tertiarySystemGroupedBackground.
  let raised = Self.role(dark: .Palette.raised, light: .tertiarySystemGroupedBackground)
  /// Hairlines and outlines. Dark #1E2923; light = separator.
  let border = Self.role(dark: .Palette.border, light: .separator)
  /// Body text and amounts. Dark #E8EFEA; light = label.
  let textPrimary = Self.role(dark: .Palette.textPrimary, light: .label)
  /// Supporting text: freshness labels, captions, counterpart labels. Dark #A9B6AE; light =
  /// secondaryLabel.
  let textMuted = Self.role(dark: .Palette.textMuted, light: .secondaryLabel)
  /// Mint accent for marks and fills. Dark #86E3A8; light #187A42 (owner's decision C2). The
  /// app-wide tint is the `AccentColor` set (same values), which SwiftUI applies as `.tint` by
  /// itself.
  let accent = Color(.Palette.accent)
  /// Text, icons and spinners on an `accent` fill. Dark #06130C (12.3:1 on mint); light white
  /// (5.4:1 on #187A42). Per appearance: neither colour reaches 4.5:1 on both accents. A filled
  /// accent button is `PrimaryButton` / `.buttonStyle(.nettPrimary)`, which uses it.
  let onAccent = Color(.Palette.onAccent)
  /// The fill of an accent swipe action: the light accent #187A42 in both appearances. iOS draws
  /// swipe-action labels white whatever the tint, and white on mint is 1.5:1; on #187A42 it is
  /// 5.4:1 (proposed in the button fix, 4 Dec 2026).
  let swipeAccent = Color(
    uiColor: UIColor(resource: .Palette.accent).resolvedColor(with: UITraitCollection(userInterfaceStyle: .light)))
  /// Money in ("+Rs 5,000.00") and done marks. Dark: system green; light #187A42 (`StatusRole`).
  let moneyIn = Color(uiColor: StatusRole.moneyIn.uiColor)
  /// Attention: stale, held, over a cap, needs review, Home's "Over by". Dark: system orange; light
  /// #7A5600.
  let warning = Color(uiColor: StatusRole.warning.uiColor)
  /// Errors. Dark: system red; light #C4221F.
  let danger = Color(uiColor: StatusRole.danger.uiColor)
  /// A destructive action's title, icon and spinner (`actionTone`): the system's destructive red,
  /// the colour iOS gives a destructive button's title, in both appearances.
  let destructive = Color(uiColor: .systemRed)

  /// The colour of a status role NettKit names (e.g. `HeroText.overByRole`).
  func status(_ role: StatusRole) -> Color {
    switch role {
    case .moneyIn: moneyIn
    case .warning: warning
    case .danger: danger
    }
  }

  /// Light (and unspecified): the live system colour. Dark: the owner's colour set.
  private static func role(dark: ColorResource, light: UIColor) -> Color {
    Color(
      uiColor: UIColor { traits in
        traits.userInterfaceStyle == .dark
          ? UIColor(resource: dark).resolvedColor(with: traits)
          : light.resolvedColor(with: traits)
      }
    )
  }
}
