import Foundation

#if canImport(UIKit)
  import UIKit
#endif

/// The status colours (money in, warning, danger): the system green, orange and red in dark mode,
/// and in light mode darker values that reach WCAG AA (4.5:1) on the grouped backgrounds, where the
/// system colours do not (2.2:1, 2.2:1, 3.5:1). Defined here once so the app, the widgets (through
/// `Color.palette`) and the share extension (which has no palette) use the same values; the light
/// values are proposed (docs/ios/DECISIONS-FOR-OWNER.md, colour choice C3 is the owner's).
public enum StatusRole: CaseIterable, Sendable {
  /// Money in ("+Rs 5,000.00") and done marks (reconciled, connected).
  case moneyIn
  /// Attention: stale, held, over a cap, needs review, Home's "Over by".
  case warning
  /// Errors.
  case danger

  /// The light-mode sRGB value: #187A42, #7A5600 (the web's D-040 amber text), #C4221F.
  public var lightHex: UInt32 {
    switch self {
    case .moneyIn: 0x187A42
    case .warning: 0x7A5600
    case .danger: 0xC4221F
    }
  }

  /// WCAG 2 contrast ratio between two sRGB colours (1...21); see `WCAG.contrast`.
  public static func contrast(_ a: UInt32, _ b: UInt32) -> Double { WCAG.contrast(a, b) }
}

#if canImport(UIKit)
  extension StatusRole {
    /// Dark: the system colour (it reads well on the forest backgrounds). Light: `lightHex`.
    public var uiColor: UIColor {
      let light = UIColor(rgb: lightHex)
      let dark: UIColor =
        switch self {
        case .moneyIn: .systemGreen
        case .warning: .systemOrange
        case .danger: .systemRed
        }
      return UIColor { traits in traits.userInterfaceStyle == .dark ? dark.resolvedColor(with: traits) : light }
    }
  }
#endif
