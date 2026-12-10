import SwiftUI
import Testing

@testable import NettKit

/// UX audit, 9 Dec 2026: setup's step names sat in four equal segments with `minimumScaleFactor`, so at
/// large text or on a narrow phone they were cut ("Statem…"). `EqualWidthHStack` asks for the widest
/// child's width in every share, so a `ViewThatFits` drops the names before any is cut.
///
/// Rendered on macOS (`Rendered`) with coloured bars of known ideal widths standing in for the
/// segments: where each colour's ink lies shows how they were laid out.
@MainActor
@Suite("Design: equal shares that ask for the widest child's width")
struct EqualWidthHStackTests {
  static let red: UInt32 = 0xFF0000
  static let blue: UInt32 = 0x0000FF
  static let green: UInt32 = 0x00AA00

  /// A bar that takes whatever width it is offered and wants `ideal` when offered none.
  static func bar(_ color: UInt32, ideal: CGFloat) -> some View {
    Color(rgb: color).frame(idealWidth: ideal, idealHeight: 10).frame(height: 10)
  }

  @Test("the ideal width is the widest child's, once per child, with the spacing between")
  func idealWidth() {
    // Typed: the macro evaluates each side alone, and an untyped `40 * 3 + 6 * 2` is an Int.
    #expect(EqualWidthHStack.idealWidth(of: [10, 40, 20], spacing: 6) == CGFloat(40 * 3 + 6 * 2))
    #expect(EqualWidthHStack.idealWidth(of: [25], spacing: 6) == 25)
    #expect(EqualWidthHStack.idealWidth(of: [], spacing: 6) == 0)
  }

  @Test("a width is shared equally after the spacing, never below zero")
  func share() {
    #expect(EqualWidthHStack.share(of: 132, count: 3, spacing: 6) == 40)
    #expect(EqualWidthHStack.share(of: 300, count: 4, spacing: 0) == 75)
    #expect(EqualWidthHStack.share(of: 10, count: 4, spacing: 6) == 0)
    #expect(EqualWidthHStack.share(of: 100, count: 0, spacing: 6) == 0)
  }

  @Test("given a width, every child gets an equal share of it, whatever its own width")
  func equalShares() throws {
    let view = EqualWidthHStack(spacing: 0) {
      Self.bar(Self.red, ideal: 20)
      Self.bar(Self.blue, ideal: 80)
      Self.bar(Self.green, ideal: 40)
    }
    let image = try Rendered(view, width: 300)
    let red = try #require(image.ink(of: Self.red))
    let blue = try #require(image.ink(of: Self.blue))
    let green = try #require(image.ink(of: Self.green))
    for ink in [red, blue, green] {
      #expect(abs(ink.width - 100) <= 1, "\(ink)")
    }
    #expect(red.maxX <= blue.minX + 1 && blue.maxX <= green.minX + 1, "in order, side by side")
  }

  @Test("in ViewThatFits it gives way when the widest child wouldn't fit its share, where an HStack would not")
  func givesWay() throws {
    func stepper(width: CGFloat) throws -> Rendered {
      try Rendered(
        ViewThatFits(in: .horizontal) {
          EqualWidthHStack(spacing: 0) {
            Self.bar(Self.red, ideal: 20)
            Self.bar(Self.blue, ideal: 120)
          }
          Self.bar(Self.green, ideal: 10).frame(width: 10)
        },
        width: width)
    }
    // 20 + 120 = 140 would fit 200 side by side, but an equal share is 100: the blue would be cut.
    let narrow = try stepper(width: 200)
    #expect(narrow.ink(of: Self.green) != nil, "the fallback")
    #expect(narrow.ink(of: Self.red) == nil && narrow.ink(of: Self.blue) == nil)
    // 240 fits both at 120 each.
    let wide = try stepper(width: 260)
    #expect(wide.ink(of: Self.red) != nil && wide.ink(of: Self.blue) != nil)
    #expect(wide.ink(of: Self.green) == nil)
  }
}
