import Foundation
import Testing

@testable import NettKit

/// The accent colour sets, read from the asset catalog the app compiles: text on the accent must
/// reach WCAG AA (4.5:1) in every appearance. On first install it was white on mint, 1.5:1.
@Suite("Design: on-accent text reaches AA on the accent, light and dark")
struct AccentContrastTests {
  /// One `.colorset/Contents.json`: its colour per appearance ("any", "dark", ...), as 0xRRGGBB.
  struct ColorSet {
    let name: String
    let values: [String: UInt32]

    init(_ name: String) throws {
      self.name = name
      let url = KitRepo.url("apps/ios/Shared/Palette.xcassets/\(name).colorset/Contents.json")
      let json = try #require(try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
      let colors = try #require(json["colors"] as? [[String: Any]], "\(name): no colors")
      var values: [String: UInt32] = [:]
      for entry in colors {
        let appearance =
          (entry["appearances"] as? [[String: String]])?.map { "\($0["appearance"] ?? "")=\($0["value"] ?? "")" }
          .joined(separator: ",") ?? "any"
        let color = try #require(entry["color"] as? [String: Any], "\(name) \(appearance): no color")
        #expect(color["color-space"] as? String == "srgb", "\(name) \(appearance): the maths assume sRGB")
        let parts = try #require(color["components"] as? [String: String], "\(name) \(appearance): no components")
        let channel = { (key: String) throws -> UInt32 in
          try #require(parts[key].flatMap(Self.component), "\(name) \(appearance): bad \(key) \(parts[key] ?? "nil")")
        }
        #expect(try channel("alpha") == 255, "\(name) \(appearance): the maths assume an opaque colour")
        values[appearance] = try channel("red") << 16 | channel("green") << 8 | channel("blue")
      }
      self.values = values
    }

    /// "0x4C" (hex), "0.298" (0...1) or "76" (0...255) → 0...255.
    static func component(_ text: String) -> UInt32? {
      if text.hasPrefix("0x") { return UInt32(text.dropFirst(2), radix: 16).flatMap { $0 <= 255 ? $0 : nil } }
      if text.contains(".") {
        guard let value = Double(text), (0...1).contains(value) else { return nil }
        return UInt32((value * 255).rounded())
      }
      return UInt32(text).flatMap { $0 <= 255 ? $0 : nil }
    }
  }

  static let any = "any"
  static let dark = "luminosity=dark"

  /// The appearances where `text` on `fill` is under 4.5:1 (or missing from one of them).
  static func failures(text: [String: UInt32], on fill: [String: UInt32]) -> [String] {
    Set(text.keys).union(fill.keys).sorted().filter { appearance in
      guard let t = text[appearance], let f = fill[appearance] else { return true }
      return WCAG.contrast(t, f) < 4.5
    }
  }

  @Test("OnAccent on Accent and on AccentColor (the tint) reaches 4.5:1 in light and dark")
  func contrast() throws {
    let onAccent = try ColorSet("Palette/OnAccent")
    for fill in [try ColorSet("Palette/Accent"), try ColorSet("AccentColor")] {
      #expect(Set(fill.values.keys) == [Self.any, Self.dark], "\(fill.name): \(fill.values.keys.sorted())")
      #expect(Self.failures(text: onAccent.values, on: fill.values).isEmpty, "\(fill.name)")
      for (appearance, color) in fill.values {
        let ratio = WCAG.contrast(try #require(onAccent.values[appearance]), color)
        #expect(ratio >= 4.5, "\(fill.name) \(appearance): \(ratio)")
      }
    }
  }

  @Test("the check fails for white on mint, the first-install defect")
  func checkBites() {
    let mint: [String: UInt32] = [Self.any: 0x187A42, Self.dark: 0x86E3A8]
    #expect(Self.failures(text: [Self.any: 0xFFFFFF, Self.dark: 0xFFFFFF], on: mint) == [Self.dark])
    #expect(Self.failures(text: [Self.any: 0x06130C, Self.dark: 0x06130C], on: mint) == [Self.any])
    #expect(Self.failures(text: [Self.any: 0xFFFFFF], on: mint) == [Self.dark], "a missing appearance fails")
  }

  @Test("the light accent is #187A42 (owner's decision C2) and the dark accent mint #86E3A8")
  func values() throws {
    let accent = try ColorSet("Palette/Accent")
    let tint = try ColorSet("AccentColor")
    let onAccent = try ColorSet("Palette/OnAccent")
    #expect(accent.values == tint.values, "the tint and Color.palette.accent are one colour")
    #expect(accent.values == [Self.any: 0x187A42, Self.dark: 0x86E3A8])
    #expect(onAccent.values == [Self.any: 0xFFFFFF, Self.dark: 0x06130C])
  }

  @Test("the share extension's AccentRole matches the colour sets")
  func accentRoleMatches() throws {
    let sets: [(AccentRole, ColorSet)] = [(.accent, try ColorSet("Palette/Accent")), (.onAccent, try ColorSet("Palette/OnAccent"))]
    for (role, set) in sets {
      #expect(set.values[Self.any] == role.lightHex, "\(role) light")
      #expect(set.values[Self.dark] == role.darkHex, "\(role) dark")
    }
  }

  /// The orchestrator's figures, checked: on-accent has to be per appearance.
  @Test("the ratios: white on mint 1.5, #06130C on mint 12.3, white on #187A42 5.4, #06130C on #187A42 3.5")
  func ratios() {
    #expect(abs(WCAG.contrast(0xFFFFFF, 0x86E3A8) - 1.55) < 0.01)
    #expect(abs(WCAG.contrast(0x06130C, 0x86E3A8) - 12.26) < 0.01)
    #expect(abs(WCAG.contrast(0xFFFFFF, 0x187A42) - 5.38) < 0.01)
    #expect(abs(WCAG.contrast(0x06130C, 0x187A42) - 3.53) < 0.01)
    #expect(WCAG.contrast(0xFFFFFF, 0x1F8A4C) < 4.5, "the old light placeholder failed with white (4.4:1)")
  }

  /// iOS draws swipe-action labels white whatever the tint, so `Color.palette.swipeAccent` is the
  /// light accent in both appearances.
  @Test("white on the light accent reaches 4.5:1 (swipe actions)")
  func swipeAccent() throws {
    let light = try #require(try ColorSet("Palette/Accent").values[Self.any])
    #expect(WCAG.contrast(0xFFFFFF, light) >= 4.5)
  }

  @Test("colour set components parse in all three notations")
  func components() {
    #expect(ColorSet.component("0x4C") == 0x4C)
    #expect(ColorSet.component("0.298") == 76)
    #expect(ColorSet.component("1.000") == 255)
    #expect(ColorSet.component("76") == 76)
    #expect(ColorSet.component("0x1FF") == nil)
    #expect(ColorSet.component("256") == nil)
    #expect(ColorSet.component("1.5") == nil)
  }
}
