import CoreGraphics
import SwiftUI
import Testing

@testable import NettKit

/// Home's greeting (owner, UI4, 4 Dec 2026): never truncated. Rendered with `ImageRenderer` on
/// macOS in the large title's style (macOS draws `.largeTitle` at 26 pt, the iPhone at 34 pt and
/// larger with Dynamic Type; the layout rule is the same). Synthetic names only.
///
/// "All of it shows" is measured as ink: the dark pixels of the text. Wrapping moves glyphs but
/// keeps every one, so the heading's ink equals the whole greeting's drawn on one unbounded line;
/// a truncated line loses the cut glyphs (and adds a short "…").
@MainActor
@Suite("Home: the greeting heading wraps, never truncates")
struct GreetingHeadingRenderTests {
  /// Home's content width on phones from 320 to 440 pt (the list's 16 pt margins; 20 pt on a Max).
  static let widths: [CGFloat] = [288, 343, 361, 370, 400]

  static let evening = Date(timeIntervalSince1970: 1_796_342_400 + 19 * 3_600)  // 2026-12-04 19:00 UTC
  static func greeting(_ name: String?) -> GreetingText.Greeting {
    GreetingText.parts(now: evening, timeZone: TimeZone(identifier: "UTC")!, displayName: name)
  }

  nonisolated static let longName = "Sampleperson Withaverylongsyntheticname"

  /// `view` in black on white (`scheme` only for the review PNGs).
  static func render(_ view: some View, width: CGFloat? = nil, scheme: ColorScheme = .light) throws -> Rendered {
    try Rendered(styled(view, scheme: scheme), scheme: scheme, width: width)
  }

  static func styled(_ view: some View, scheme: ColorScheme) -> some View {
    view
      .foregroundStyle(scheme == .dark ? Color(rgb: 0xE8EFEA) : Color(rgb: 0x000000))
      .background(scheme == .dark ? Color(rgb: 0x070C0A) : Color(rgb: 0xFFFFFF))
  }

  /// The pixels of text (dark on the white page).
  static func ink(_ image: Rendered) -> Int {
    image.opaqueColors.filter { color, _ in
      let (r, g, b) = ((color >> 16) & 0xFF, (color >> 8) & 0xFF, color & 0xFF)
      return r + g + b < 3 * 0x80
    }.values.reduce(0, +)
  }

  /// The greeting drawn on one line with no width limit: all of its ink.
  static func whole(_ text: String) throws -> Rendered {
    try render(Text(text).font(GreetingHeading.font).fixedSize())
  }

  /// How the navigation bar's large title drew it: one line, the width it had.
  static func oneLine(_ text: String, width: CGFloat) -> some View {
    Text(text).font(GreetingHeading.font).lineLimit(1).frame(width: width, alignment: .leading)
  }

  @Test("regression: a long name the one-line title cut short shows in full, the name on its own line")
  func longNameWraps() throws {
    let greeting = Self.greeting(Self.longName)
    let width: CGFloat = 343
    let whole = try Self.whole(greeting.text)
    #expect(whole.size.width > width, "the case must not fit on one line")

    let old = try Self.render(Self.oneLine(greeting.text, width: width))
    #expect(Double(Self.ink(old)) < 0.9 * Double(Self.ink(whole)), "the old layout should have been cut short")

    let heading = try Self.render(GreetingHeading(greeting), width: width)
    #expect(heading.size.width == width)
    #expect(Double(Self.ink(heading)) >= 0.98 * Double(Self.ink(whole)), "some of the greeting is missing")
    #expect(heading.size.height >= 2 * old.size.height - 1, "the heading must grow to two lines")

    // "Good evening," alone on the first line: the name starts the second.
    let lead = try Self.whole(greeting.lead)
    let firstLine = CGRect(x: 0, y: 0, width: width, height: old.size.height)
    let firstLineInk = heading.points(of: 0x000000, in: firstLine, tolerance: 0x60)
    let right = try #require(firstLineInk.map(\.x).max())
    #expect(abs(right - lead.size.width) < 3, "the first line ends at \(right), \"\(greeting.lead)\" is \(lead.size.width)")

    for (name, view) in [("old", AnyView(Self.oneLine(greeting.text, width: width))), ("new", AnyView(GreetingHeading(greeting)))] {
      for scheme in [ColorScheme.light, .dark] {
        try RenderArchive.save(
          Self.styled(view.frame(width: width), scheme: scheme).padding(16).background(scheme == .dark ? Color(rgb: 0x070C0A) : Color(rgb: 0xFFFFFF)),
          name: "greeting-\(name)-\(Int(width))-\(scheme == .dark ? "dark" : "light")", scheme: scheme)
      }
    }
  }

  @Test(
    "every name shows in full at every phone width",
    arguments: [
      "Sam", "Sample Owner", longName, "Samplefirstname Samplemiddlename Samplelastname",
      "Asampleveryveryverylongsinglewordnamewithnospaces",
    ])
  func everyWidth(_ name: String) throws {
    let greeting = Self.greeting(name)
    let whole = try Self.whole(greeting.text)
    for width in Self.widths {
      let heading = try Self.render(GreetingHeading(greeting), width: width)
      #expect(heading.size.width == width)
      #expect(Double(Self.ink(heading)) >= 0.98 * Double(Self.ink(whole)), "\"\(name)\" at \(width) pt")
    }
  }

  @Test("a greeting that fits stays on one line, as before; no name greets without one")
  func fitsOnOneLine() throws {
    for name in ["Sam", nil] as [String?] {
      let greeting = Self.greeting(name)
      let whole = try Self.whole(greeting.text)
      let heading = try Self.render(GreetingHeading(greeting), width: 343)
      #expect(heading.size.height == whole.size.height, "\(greeting.text)")
      #expect(Self.ink(heading) == Self.ink(whole))
    }
    #expect(Self.greeting(nil).text == "Good evening")
  }

  @Test("until Home has loaded, the heading says Home")
  func untilLoaded() throws {
    let heading = try Self.render(GreetingHeading(nil), width: 343)
    let home = try Self.whole(GreetingHeading.untilLoaded)
    #expect(Self.ink(heading) == Self.ink(home))
    #expect(GreetingHeading.untilLoaded == "Home")
  }
}
