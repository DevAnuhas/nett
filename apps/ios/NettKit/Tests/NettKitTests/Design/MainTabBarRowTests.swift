import SwiftUI
import Testing

@testable import NettKit

/// The tab row as drawn (owner, 9 Dec 2026: "make it align with the plus button", "the navbar is
/// still squeezed"). Liquid Glass draws nothing off-screen, so these give the pill and Add a plain
/// fill in the glass's place and measure the shapes.
@MainActor
@Suite("Design: the tab row as drawn")
struct MainTabBarRowTests {
  static let accent: UInt32 = 0x86E3A8
  static let onAccent: UInt32 = 0x06130C
  static let text: UInt32 = 0xE8EFEA
  static let selection: UInt32 = 0x2A3630
  /// The stand-in for the glass.
  static let material: UInt32 = 0x141D19
  static let colors = MainTabBarRow.Colors(
    accent: Color(rgb: accent), onAccent: Color(rgb: onAccent), text: Color(rgb: text), selection: Color(rgb: selection))

  static func row(_ tab: Router.Tab, badge: Int = 0) -> some View {
    MainTabBarRow(
      selection: tab, questionsBadge: badge, colors: colors,
      surface: { content, part in AnyView(content.background(Color(rgb: material), in: part.shape)) },
      select: { _ in }, add: {})
  }

  /// The smallest rectangle around every pixel of `color` inside `rect`.
  static func bounds(of color: UInt32, in image: Rendered, _ rect: CGRect) throws -> CGRect {
    let points = image.points(of: color, in: rect, tolerance: 6)
    let (xs, ys) = (points.map(\.x), points.map(\.y))
    let minX = try #require(xs.min(), "no \(hex(color)) in \(rect)")
    return CGRect(x: minX, y: ys.min() ?? 0, width: (xs.max() ?? 0) - minX, height: (ys.max() ?? 0) - (ys.min() ?? 0))
  }

  static func pillFrame(width: CGFloat) -> CGRect {
    CGRect(x: MainTabBarLayout.sideMargin, y: 0, width: MainTabBarLayout.pillWidth(rowWidth: width), height: MainTabBarLayout.barHeight)
  }

  @Test("the row is as wide as it is given and exactly one bar tall", arguments: [CGFloat(320), 393, 430])
  func rowSize(width: CGFloat) throws {
    #expect(try Rendered(Self.row(.home), scheme: .dark, width: width).size == CGSize(width: width, height: MainTabBarLayout.barHeight))
  }

  @Test("the pill fills the row up to Add, and Add is a circle of the pill's height on the same line",
        arguments: [CGFloat(320), 393, 430])
  func oneLine(width: CGFloat) throws {
    let image = try Rendered(Self.row(.more), scheme: .dark, width: width)
    let expected = Self.pillFrame(width: width)
    let whole = CGRect(x: 0, y: 0, width: width, height: MainTabBarLayout.barHeight)
    let left = CGRect(x: 0, y: 0, width: expected.maxX + MainTabBarLayout.gap / 2, height: whole.height)
    let pill = try Self.bounds(of: Self.material, in: image, left)
    let add = try Self.bounds(of: Self.material, in: image, whole.divided(atDistance: left.width, from: .minXEdge).remainder)
    for (found, wanted) in [
      (pill, expected),
      (add, CGRect(x: width - MainTabBarLayout.sideMargin - MainTabBarLayout.barHeight, y: 0, width: MainTabBarLayout.barHeight, height: MainTabBarLayout.barHeight)),
    ] {
      #expect(abs(found.minX - wanted.minX) <= 0.5 && abs(found.maxX - wanted.maxX) <= 0.5, "\(found) vs \(wanted)")
      #expect(abs(found.minY - wanted.minY) <= 0.5 && abs(found.maxY - wanted.maxY) <= 0.5, "\(found) vs \(wanted)")
    }
    #expect(abs(add.minX - pill.maxX - MainTabBarLayout.gap) <= 0.75)
    #expect(abs(pill.midY - add.midY) <= 0.25 && abs(pill.height - add.height) <= 0.25)
  }

  @Test("each tab's capsule fills its slot: the four slots are equal and span the whole pill, top to bottom",
        arguments: [CGFloat(320), 393, 430])
  func slots(width: CGFloat) throws {
    let pill = Self.pillFrame(width: width)
    let slot = MainTabBarLayout.slotWidth(pillWidth: pill.width, count: 4)
    for (index, tab) in Router.Tab.allCases.enumerated() {
      let image = try Rendered(Self.row(tab), scheme: .dark, width: width)
      let expected = CGRect(
        x: pill.minX + MainTabBarLayout.pillInset + CGFloat(index) * slot, y: MainTabBarLayout.pillInset,
        width: slot, height: MainTabBarLayout.barHeight - 2 * MainTabBarLayout.pillInset)
      // Along the centre line and down the middle only: the soft edges of the other tabs' symbols
      // pass through shades close to the capsule's.
      let across = try Self.bounds(
        of: Self.selection, in: image, CGRect(x: expected.minX - 3, y: pill.midY - 0.5, width: slot + 6, height: 1))
      let down = try Self.bounds(of: Self.selection, in: image, CGRect(x: expected.midX - 0.5, y: 0, width: 1, height: pill.height))
      #expect(abs(across.minX - expected.minX) <= 0.5, "\(tab) \(across)")
      #expect(abs(across.maxX - expected.maxX) <= 0.5, "\(tab) \(across)")
      #expect(abs(down.minY - expected.minY) <= 0.5, "\(tab) \(down)")
      #expect(abs(down.maxY - expected.maxY) <= 0.5, "\(tab) \(down)")
    }
  }

  @Test("Add's plus sits on the pill's centre line, in the middle of its circle", arguments: [CGFloat(320), 393, 430])
  func addCentred(width: CGFloat) throws {
    let image = try Rendered(Self.row(.home), scheme: .dark, width: width)
    let circle = CGRect(
      x: width - MainTabBarLayout.sideMargin - MainTabBarLayout.barHeight, y: 0,
      width: MainTabBarLayout.barHeight, height: MainTabBarLayout.barHeight)
    let plus = try Self.bounds(of: Self.accent, in: image, circle)
    #expect(abs(plus.midX - circle.midX) <= 0.75, "\(plus)")
    #expect(abs(plus.midY - MainTabBarLayout.barHeight / 2) <= 0.75, "\(plus)")
  }

  @Test("only the selected tab is in the accent; the others are in the text colour")
  func selectedTint() throws {
    let width: CGFloat = 393
    let pill = Self.pillFrame(width: width)
    let slot = MainTabBarLayout.slotWidth(pillWidth: pill.width, count: 4)
    for (selected, tab) in Router.Tab.allCases.enumerated() {
      let image = try Rendered(Self.row(tab), scheme: .dark, width: width)
      for index in Router.Tab.allCases.indices {
        let rect = CGRect(x: pill.minX + MainTabBarLayout.pillInset + CGFloat(index) * slot, y: 0, width: slot, height: pill.height)
        #expect(image.contains(Self.accent, in: rect, tolerance: 6) == (index == selected), "\(tab), slot \(index)")
        #expect(image.contains(Self.text, in: rect, tolerance: 6) == (index != selected), "\(tab), slot \(index)")
      }
    }
  }

  @Test("the Questions badge is drawn only when something is open, in the accent with the count on it")
  func badge() throws {
    let width: CGFloat = 393
    let pill = Self.pillFrame(width: width)
    let slot = MainTabBarLayout.slotWidth(pillWidth: pill.width, count: 4)
    let questions = CGRect(x: pill.minX + MainTabBarLayout.pillInset + 2 * slot, y: 0, width: slot, height: pill.height)
    #expect(!(try Rendered(Self.row(.home), scheme: .dark, width: width)).contains(Self.accent, in: questions, tolerance: 6))
    let withBadge = try Rendered(Self.row(.home, badge: 7), scheme: .dark, width: width)
    let badge = try Self.bounds(of: Self.accent, in: withBadge, questions)
    #expect(badge.midX > questions.midX, "to the right of the icon: \(badge)")
    #expect(badge.midY < questions.midY, "above the centre: \(badge)")
    #expect(badge.minY >= 0 && badge.maxX <= questions.maxX, "inside the pill: \(badge)")
    #expect(withBadge.contains(Self.onAccent, in: badge, tolerance: 40), "the count")
    // 99+ still fits its slot.
    let most = try Self.bounds(of: Self.accent, in: try Rendered(Self.row(.home, badge: 250), scheme: .dark, width: 320), CGRect(x: 0, y: 0, width: 320, height: pill.height))
    #expect(most.width > badge.width)
  }

  @Test("review renders")
  func renders() throws {
    for (name, width, tab, badge) in [("tabbar-393-questions", CGFloat(393), Router.Tab.questions, 1), ("tabbar-320-home", 320, .home, 120), ("tabbar-430-more", 430, .more, 0)] {
      try RenderArchive.save(
        Self.row(tab, badge: badge).padding(.vertical, 12).background(Color(rgb: 0x070C0A)), name: name, scheme: .dark, width: width)
    }
  }
}
