import Foundation

#if canImport(UIKit)
  import UIKit
#endif

/// WCAG 2 contrast between sRGB colours written as `0xRRGGBB`, for the palette's tests and docs.
public enum WCAG {
  /// The contrast ratio between two sRGB colours (1...21). Text needs 4.5 (AA).
  public static func contrast(_ a: UInt32, _ b: UInt32) -> Double {
    let (la, lb) = (luminance(a), luminance(b))
    return (max(la, lb) + 0.05) / (min(la, lb) + 0.05)
  }

  /// Relative luminance (0 black ... 1 white).
  static func luminance(_ hex: UInt32) -> Double {
    func channel(_ shift: UInt32) -> Double {
      let c = Double((hex >> shift) & 0xFF) / 255
      return c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4)
    }
    return 0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0)
  }
}

#if canImport(UIKit)
  extension UIColor {
    /// An opaque sRGB colour from `0xRRGGBB`.
    convenience init(rgb hex: UInt32) {
      self.init(
        red: CGFloat((hex >> 16) & 0xFF) / 255, green: CGFloat((hex >> 8) & 0xFF) / 255,
        blue: CGFloat(hex & 0xFF) / 255, alpha: 1)
    }
  }
#endif
