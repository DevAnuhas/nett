import SwiftUI
import Testing

@testable import NettKit

/// At the largest text, Cash's "Counted 15 days ago" chip wrapped onto two lines inside the
/// account's header and its second line was cut off: the flow layout measured it at one line's
/// height (simulator screenshots, 9 Dec 2026).
@MainActor
@Suite("Design: chips wrap without losing a line")
struct FlowLayoutTests {
  static let ink: UInt32 = 0xC4221F

  static func chip(_ text: String) -> some View {
    Text(text).font(.system(size: 17)).foregroundStyle(Color(rgb: ink)).padding(4)
  }

  @Test("a chip wider than the row is as tall as its wrapped lines, inside the layout as alone")
  func wrappedChipKeepsItsLines() throws {
    let words = "Counted fifteen days ago, from the last count"
    let alone = try Rendered(Self.chip(words).frame(width: 120, alignment: .leading).background(Color.white), width: 120)
    let flowed = try Rendered(FlowLayout { Self.chip(words) }.background(Color.white), width: 120)
    #expect(alone.size.height > 40, "the words wrap at 120 pt")
    #expect(flowed.size.height == alone.size.height)
    #expect(flowed.runs(of: Self.ink, atX: 10).count == alone.runs(of: Self.ink, atX: 10).count, "every line drawn")
  }

  @Test("short chips share a line, and wrap onto the next when the row is full")
  func shortChipsFlow() throws {
    let oneLine = try Rendered(Self.chip("Verified"), width: nil)
    let two = try Rendered(FlowLayout(spacing: 6) { Self.chip("Verified"); Self.chip("Estimated") }, width: 400)
    #expect(two.size.height == oneLine.size.height, "side by side")
    let stacked = try Rendered(FlowLayout(spacing: 6) { Self.chip("Verified"); Self.chip("Estimated") }, width: oneLine.size.width + 10)
    #expect(stacked.size.height == oneLine.size.height * 2 + 6, "one per line")
  }
}
