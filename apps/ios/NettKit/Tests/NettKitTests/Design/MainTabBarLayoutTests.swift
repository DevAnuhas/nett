import CoreGraphics
import Testing

@testable import NettKit

/// Owner, 9 Dec 2026: the tab pill was narrower than its space, shorter than Add and above its
/// centre. One height, one row, and the widths below are the whole layout.
@Suite("Design: the floating tab pill and Add")
struct MainTabBarLayoutTests {
  @Test("Add is a circle as tall as the pill, with room between them")
  func oneHeight() {
    #expect(MainTabBarLayout.barHeight >= ControlSpacing.minimumTarget)
    #expect(MainTabBarLayout.gap >= ControlSpacing.medium)
    #expect(MainTabBarLayout.addLabel == "Add")
  }

  @Test("the pill takes all the width Add and the margins leave, in four equal slots",
        arguments: [CGFloat(320), 375, 393, 430])
  func equalSlots(width: CGFloat) {
    let pill = MainTabBarLayout.pillWidth(rowWidth: width)
    #expect(MainTabBarLayout.sideMargin + pill + MainTabBarLayout.gap + MainTabBarLayout.barHeight + MainTabBarLayout.sideMargin == width)
    let slot = MainTabBarLayout.slotWidth(pillWidth: pill, count: 4)
    #expect(4 * slot + 2 * MainTabBarLayout.pillInset == pill)
    #expect(slot >= ControlSpacing.minimumTarget)
    #expect(MainTabBarLayout.iconSize + 2 * ControlSpacing.medium < slot)
  }

  @Test("a row too narrow for anything, or no tabs, never gives a negative size")
  func degenerate() {
    #expect(MainTabBarLayout.pillWidth(rowWidth: 0) == 0)
    #expect(MainTabBarLayout.pillWidth(rowWidth: .infinity) == 0)
    #expect(MainTabBarLayout.slotWidth(pillWidth: 0, count: 4) == 0)
    #expect(MainTabBarLayout.slotWidth(pillWidth: 300, count: 0) == 0)
  }

  @Test("a touch picks the slot under it, and the nearest one past either end")
  func slotUnderTouch() {
    let pill: CGFloat = 288
    let slot = MainTabBarLayout.slotWidth(pillWidth: pill, count: 4)
    #expect(MainTabBarLayout.slotIndex(x: -40, pillWidth: pill, count: 4) == 0)
    #expect(MainTabBarLayout.slotIndex(x: 0, pillWidth: pill, count: 4) == 0)
    #expect(MainTabBarLayout.slotIndex(x: MainTabBarLayout.pillInset + slot - 1, pillWidth: pill, count: 4) == 0)
    #expect(MainTabBarLayout.slotIndex(x: MainTabBarLayout.pillInset + slot + 1, pillWidth: pill, count: 4) == 1)
    #expect(MainTabBarLayout.slotIndex(x: pill / 2 + 1, pillWidth: pill, count: 4) == 2)
    #expect(MainTabBarLayout.slotIndex(x: pill, pillWidth: pill, count: 4) == 3)
    #expect(MainTabBarLayout.slotIndex(x: pill + 500, pillWidth: pill, count: 4) == 3)
    #expect(MainTabBarLayout.slotIndex(x: .nan, pillWidth: pill, count: 4) == nil)
    #expect(MainTabBarLayout.slotIndex(x: 10, pillWidth: 0, count: 4) == nil)
    #expect(MainTabBarLayout.slotIndex(x: 10, pillWidth: pill, count: 0) == nil)
  }

  @Test("a touch that ends well off the pill is let go, like a button")
  func touchLetGo() {
    #expect(MainTabBarLayout.keepsTouch(y: 0))
    #expect(MainTabBarLayout.keepsTouch(y: MainTabBarLayout.barHeight))
    #expect(MainTabBarLayout.keepsTouch(y: -MainTabBarLayout.touchSlop))
    #expect(!MainTabBarLayout.keepsTouch(y: -MainTabBarLayout.touchSlop - 1))
    #expect(!MainTabBarLayout.keepsTouch(y: MainTabBarLayout.barHeight + MainTabBarLayout.touchSlop + 1))
    #expect(!MainTabBarLayout.keepsTouch(y: .nan))
  }

  @Test("the bar floats a set distance above the screen's edge: lower than the Home indicator's inset, never touching the edge")
  func bottomGap() {
    #expect(MainTabBarLayout.bottomGap(safeAreaBottom: 34) == 34 - MainTabBarLayout.homeIndicatorOverlap)
    #expect(MainTabBarLayout.bottomGap(safeAreaBottom: 21) == MainTabBarLayout.minimumBottomClearance)
    #expect(MainTabBarLayout.bottomGap(safeAreaBottom: 0) == MainTabBarLayout.minimumBottomClearance)
    #expect(MainTabBarLayout.bottomGap(safeAreaBottom: -5) == MainTabBarLayout.minimumBottomClearance)
    #expect(MainTabBarLayout.bottomGap(safeAreaBottom: .nan) == MainTabBarLayout.minimumBottomClearance)
    // The Home indicator (about 13 pt of the inset) stays clear under the bar.
    #expect(MainTabBarLayout.bottomGap(safeAreaBottom: 34) >= 21)
  }

  @Test("content scrolls its last row clear of the bar: what the bar covers above the safe area, plus a gap",
        arguments: [CGFloat(34), 21, 0])
  func scrollClearance(safeArea: CGFloat) {
    let clearance = MainTabBarLayout.scrollClearance(safeAreaBottom: safeArea)
    let barTop = MainTabBarLayout.bottomGap(safeAreaBottom: safeArea) + MainTabBarLayout.barHeight
    #expect(safeArea + clearance == barTop + MainTabBarLayout.contentClearance)
    #expect(clearance > 0)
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
    #expect(MainTabBarLayout.badgeText(101) == "99+")
    #expect(MainTabBarLayout.badgeSpoken(100) == "100 open")
    #expect(MainTabBarLayout.badgeSpoken(101) == "101 open")
  }
}
