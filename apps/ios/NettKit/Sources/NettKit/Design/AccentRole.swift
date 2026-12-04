import Foundation

#if canImport(UIKit)
  import UIKit
#endif

/// The accent and the colour drawn on it, as values, for the share extension, which compiles
/// neither `Shared/Palette.swift` nor its colour sets. The app and the widgets read the same
/// values from the colour sets (`Color.palette.accent`, `.onAccent`, and `AccentColor`, the tint);
/// `AccentContrastTests` fails if the colour sets and these values ever differ.
///
/// Dark "Deep forest": mint #86E3A8 with #06130C on it (12.3:1). Light (owner's decision C2,
/// 4 Dec 2026): #187A42 with white on it (5.4:1). On-accent is per appearance: white on mint is
/// 1.5:1, and #06130C on #187A42 is 3.5:1, so neither colour works in both.
public enum AccentRole: CaseIterable, Sendable {
  /// Marks, links, the tint, and the fill of the primary button.
  case accent
  /// Text, icons and spinners on an `accent` fill.
  case onAccent

  /// The light ("any") appearance, sRGB `0xRRGGBB`.
  public var lightHex: UInt32 {
    switch self {
    case .accent: 0x187A42
    case .onAccent: 0xFFFFFF
    }
  }

  /// The dark appearance, sRGB `0xRRGGBB`.
  public var darkHex: UInt32 {
    switch self {
    case .accent: 0x86E3A8
    case .onAccent: 0x06130C
    }
  }
}

#if canImport(UIKit)
  extension AccentRole {
    /// `lightHex` or `darkHex`, following the trait collection.
    public var uiColor: UIColor {
      let (light, dark) = (UIColor(rgb: lightHex), UIColor(rgb: darkHex))
      return UIColor { traits in traits.userInterfaceStyle == .dark ? dark : light }
    }
  }
#endif
