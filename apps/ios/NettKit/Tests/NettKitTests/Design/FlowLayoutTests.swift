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

  static func pair() -> some View {
    FlowLayout(spacing: 6) {
      chip("Verified")
      chip("Estimated")
    }
  }

  @Test("short chips share a line, and wrap onto the next when the row is full")
  func shortChipsFlow() throws {
    let verified = try Rendered(Self.chip("Verified"), width: nil)
    let estimated = try Rendered(Self.chip("Estimated"), width: nil)
    let two = try Rendered(Self.pair(), width: 400)
    #expect(two.size.height == max(verified.size.height, estimated.size.height), "side by side")
    // Room for either chip on its own line, not for both on one. The row is wider than the wider
    // chip: one only as wide as "Verified" would make the longer "Estimated" wrap inside itself.
    let row = max(verified.size.width, estimated.size.width) + 10
    let stacked = try Rendered(Self.pair(), width: row)
    #expect(stacked.size.height == verified.size.height + 6 + estimated.size.height, "one per line")
  }
}
