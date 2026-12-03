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
  /// Attention: stale, held, over a cap, needs review.
  case warning
  /// Errors and "Over by".
  case danger

  /// The light-mode sRGB value: #187A42, #7A5600 (the web's D-040 amber text), #C4221F.
  public var lightHex: UInt32 {
    switch self {
    case .moneyIn: 0x187A42
    case .warning: 0x7A5600
    case .danger: 0xC4221F
    }
  }

  /// WCAG 2 contrast ratio between two sRGB colours (1...21).
  public static func contrast(_ a: UInt32, _ b: UInt32) -> Double {
    let (la, lb) = (luminance(a), luminance(b))
    return (max(la, lb) + 0.05) / (min(la, lb) + 0.05)
  }

  static func luminance(_ hex: UInt32) -> Double {
    func channel(_ shift: UInt32) -> Double {
      let c = Double((hex >> shift) & 0xFF) / 255
      return c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4)
    }
    return 0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0)
  }
}

#if canImport(UIKit)
  extension StatusRole {
    /// Dark: the system colour (it reads well on the forest backgrounds). Light: `lightHex`.
    public var uiColor: UIColor {
      let hex = lightHex
      let light = UIColor(
        red: CGFloat((hex >> 16) & 0xFF) / 255, green: CGFloat((hex >> 8) & 0xFF) / 255,
        blue: CGFloat(hex & 0xFF) / 255, alpha: 1)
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
