import AppKit
import CoreGraphics
import Testing

@testable import NettKit

/// The bottom bar's geometry (owner, UI3, 4 Dec 2026): one pill with the four tabs and a separate
/// + circle beside it, on the same bottom edge with a visible gap, at every iPhone width iOS 26
/// runs on.
@Suite("Design: main tab bar layout")
struct MainTabBarLayoutTests {
  /// Portrait widths in points: 320 (Display Zoom on an iPhone SE or a 6.1" iPhone), 375 (iPhone
  /// SE, mini), 390 / 393 / 402 (6.1"–6.3"), 414 (iPhone 11), 420 (iPhone Air), 428 / 430 / 440
  /// (Plus and Pro Max).
  static let widths: [CGFloat] = [320, 375, 390, 393, 402, 414, 420, 428, 430, 440]

  /// iOS's caption2 at the default text size (11 pt), medium, as the tab names are drawn. macOS
  /// ships the same SF Pro, so the widths match the iPhone's.
  static func labelWidth(_ title: String) -> CGFloat {
    (title as NSString).size(withAttributes: [.font: NSFont.systemFont(ofSize: 11, weight: .medium)]).width
  }

  @Test("the pill and the + fill the width between the margins, with the gap between them", arguments: widths)
  func spans(_ width: CGFloat) {
    let layout = MainTabBarLayout(width: width)
    #expect(layout.pill.minX == MainTabBarLayout.sideMargin)
    #expect(layout.add.maxX == width - MainTabBarLayout.sideMargin)
    #expect(layout.add.minX - layout.pill.maxX == MainTabBarLayout.gap)
    #expect(MainTabBarLayout.gap >= 8, "the gap must be visible")
  }

  @Test("the + is a circle as tall as the pill, on the same bottom edge, not above or inside it", arguments: widths)
  func sameBaseline(_ width: CGFloat) {
    let layout = MainTabBarLayout(width: width)
    #expect(layout.add.width == layout.add.height)
    #expect(layout.add.height == layout.pill.height)
    #expect(layout.add.maxY == layout.pill.maxY)
    #expect(layout.add.minY == layout.pill.minY)
    #expect(!layout.add.intersects(layout.pill))
  }

  @Test("every target is at least 44 pt", arguments: widths)
  func tapTargets(_ width: CGFloat) {
    let layout = MainTabBarLayout(width: width)
    #expect(layout.add.width >= MainTabBarLayout.minimumTapTarget)
    #expect(layout.itemWidth >= MainTabBarLayout.minimumTapTarget)
    #expect(layout.item(0).height >= MainTabBarLayout.minimumTapTarget)
  }

  @Test("the four tabs tile the inside of the pill exactly", arguments: widths)
  func itemsTile(_ width: CGFloat) {
    let layout = MainTabBarLayout(width: width)
    #expect(layout.tabCount == 4)
    #expect(layout.item(0).minX == layout.pill.minX + MainTabBarLayout.pillPadding)
    #expect(abs(layout.item(3).maxX - (layout.pill.maxX - MainTabBarLayout.pillPadding)) < 0.001)
    for index in 1..<layout.tabCount {
      #expect(abs(layout.item(index).minX - layout.item(index - 1).maxX) < 0.001)
    }
  }

  @Test("from 375 pt up, every tab name fits at full size", arguments: widths.filter { $0 >= 375 })
  func namesFit(_ width: CGFloat) {
    let layout = MainTabBarLayout(width: width)
    for tab in Router.Tab.allCases {
      #expect(Self.labelWidth(tab.title) <= layout.itemWidth, "\(tab.title) at \(width) pt")
    }
  }

  @Test("at 320 pt every tab name fits within the allowed shrink, which stays legible")
  func namesFitNarrowest() {
    let layout = MainTabBarLayout(width: 320)
    for tab in Router.Tab.allCases {
      let needed = layout.itemWidth / Self.labelWidth(tab.title)
      #expect(needed >= MainTabBarLayout.minimumLabelScale, "\(tab.title) would need \(needed)")
    }
    #expect(MainTabBarLayout.minimumLabelScale >= 0.9)
  }

  @Test("a gap below the bar only where there is no home indicator")
  func bottomPadding() {
    #expect(MainTabBarLayout.bottomPadding(safeAreaBottom: 0) == MainTabBarLayout.minimumBottomClearance)
    #expect(MainTabBarLayout.bottomPadding(safeAreaBottom: 34) == 0)
    #expect(MainTabBarLayout.bottomPadding(safeAreaBottom: 21) == 0)
    #expect(MainTabBarLayout.bottomPadding(safeAreaBottom: 8) == MainTabBarLayout.minimumBottomClearance - 8)
  }

  @Test("the Questions badge: none at 0, the count, 99+ past 99, spoken as the web says it")
  func badge() {
    #expect(MainTabBarLayout.badgeText(0) == nil)
    #expect(MainTabBarLayout.badgeText(-1) == nil)
    #expect(MainTabBarLayout.badgeText(7) == "7")
    #expect(MainTabBarLayout.badgeText(99) == "99")
    #expect(MainTabBarLayout.badgeText(100) == "99+")
    #expect(MainTabBarLayout.badgeSpoken(0) == nil)
    #expect(MainTabBarLayout.badgeSpoken(7) == "7 open")
  }

  @Test("the + is named Add")
  func addName() {
    #expect(MainTabBarLayout.addLabel == "Add")
  }
}
