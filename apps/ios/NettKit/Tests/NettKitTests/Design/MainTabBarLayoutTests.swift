import CoreGraphics
import Testing

@testable import NettKit

/// Owner, 9 Dec 2026: the tab pill was narrower than its space, shorter than Add and above its
/// centre. The system tab bar draws its glass inside its own frame, not on it; the bar is placed so
/// the glass lands on the pill's slot.
@Suite("Design: the floating tab pill and Add")
struct MainTabBarLayoutTests {
  /// Measured on an iPhone 14 Pro, 9 Dec 2026: a bar 289 × 83 draws its glass at (21, 0, 247, 62).
  static let measuredBar = CGSize(width: 289, height: 83)
  static let measuredGlass = CGRect(x: 21, y: 0, width: 247, height: 62)

  @Test("Add is a circle as tall as the pill, with room between them")
  func oneHeight() {
    #expect(MainTabBarLayout.barHeight == Self.measuredGlass.height, "the system glass's height, until it is measured")
    #expect(MainTabBarLayout.barHeight >= ControlSpacing.minimumTarget)
    #expect(MainTabBarLayout.gap >= ControlSpacing.medium)
    #expect(MainTabBarLayout.addLabel == "Add")
  }

  @Test("the system bar is placed so the glass it draws lands exactly on the pill's slot",
        arguments: [CGFloat(216), 289, 305, 342])
  func glassOnSlot(slotWidth: CGFloat) {
    let slot = CGSize(width: slotWidth, height: Self.measuredGlass.height)
    let frame = MainTabBarLayout.systemBarFrame(slot: slot, barSize: Self.measuredBar, glass: Self.measuredGlass)
    #expect(frame == CGRect(x: -21, y: 0, width: slotWidth + 42, height: 83))
    // The bar keeps its glass the same distance inside its frame at any width: there it is.
    let glass = CGRect(x: frame.minX + 21, y: frame.minY, width: frame.width - 42, height: 62)
    #expect(glass == CGRect(origin: .zero, size: slot))
  }

  @Test("glass drawn lower in the bar, or off-centre, is still brought onto the slot")
  func glassOffsets() {
    let frame = MainTabBarLayout.systemBarFrame(
      slot: CGSize(width: 300, height: 62), barSize: CGSize(width: 320, height: 90), glass: CGRect(x: 10, y: 6, width: 280, height: 62))
    #expect(frame == CGRect(x: -10, y: -6, width: 300 + 10 + 30, height: 90))
  }

  @Test("with no glass to measure, the bar simply takes the slot's width at its own height")
  func noGlass() {
    let slot = CGSize(width: 300, height: 62)
    let plain = CGRect(x: 0, y: 0, width: 300, height: 83)
    #expect(MainTabBarLayout.systemBarFrame(slot: slot, barSize: Self.measuredBar, glass: nil) == plain)
    #expect(MainTabBarLayout.systemBarFrame(slot: slot, barSize: Self.measuredBar, glass: .zero) == plain)
    #expect(MainTabBarLayout.systemBarFrame(slot: slot, barSize: Self.measuredBar, glass: .null) == plain)
    // Glass reported outside the bar it belongs to is not believed.
    #expect(MainTabBarLayout.systemBarFrame(slot: slot, barSize: Self.measuredBar, glass: CGRect(x: -5, y: 0, width: 400, height: 62)) == plain)
    #expect(MainTabBarLayout.systemBarFrame(slot: slot, barSize: Self.measuredBar, glass: CGRect(x: CGFloat.nan, y: 0, width: 100, height: 62)) == plain)
    // A bar that has no size yet takes the slot's.
    #expect(MainTabBarLayout.systemBarFrame(slot: slot, barSize: .zero, glass: nil) == CGRect(origin: .zero, size: slot))
  }

  /// Owner, 9 Dec 2026: the bar floated mid-screen. Its place came from an inset that held the
  /// keyboard's height. It is now placed by the window's inset alone, and the keyboard is read
  /// apart, from its layout guide.
  @Test("the keyboard is up when its guide covers the screen above the window's inset; nothing believable is no keyboard")
  func keyboardFromTheWindow() {
    // iPhone 16e: 844 pt tall, Home indicator 34. No keyboard: the guide sits on the inset.
    let none = MainTabBarLayout.BottomEdge(windowInset: 34, screenBottom: 844, keyboardTop: 810)
    #expect(none == MainTabBarLayout.BottomEdge(windowInset: 34, isKeyboardUp: false))
    // A keyboard whose top is at 508: it covers 302 above the inset; the bar's inset stays 34.
    let up = MainTabBarLayout.BottomEdge(windowInset: 34, screenBottom: 844, keyboardTop: 508)
    #expect(up == MainTabBarLayout.BottomEdge(windowInset: 34, isKeyboardUp: true))
    // A phone with a Home button: no inset.
    let se = MainTabBarLayout.BottomEdge(windowInset: 0, screenBottom: 667, keyboardTop: 451)
    #expect(se == MainTabBarLayout.BottomEdge(windowInset: 0, isKeyboardUp: true))
    // Rounding is not a keyboard; nonsense is nothing.
    #expect(!MainTabBarLayout.BottomEdge(windowInset: 34, screenBottom: 844, keyboardTop: 809.5).isKeyboardUp)
    #expect(!MainTabBarLayout.BottomEdge(windowInset: 34, screenBottom: 844, keyboardTop: 900).isKeyboardUp)
    #expect(MainTabBarLayout.BottomEdge(windowInset: .nan, screenBottom: 844, keyboardTop: 508).windowInset == 0)
    #expect(MainTabBarLayout.BottomEdge(windowInset: -3, isKeyboardUp: false).windowInset == 0)
    #expect(!MainTabBarLayout.BottomEdge(windowInset: 34, screenBottom: .infinity, keyboardTop: 508).isKeyboardUp)
  }

  /// Review of #117, 10 Dec 2026: while a keyboard was dragged down, the reader reported every frame
  /// of it. An edge keeps only what places the bar, so those frames are one edge and one report.
  @Test("a keyboard moving while it stays up is the same edge; coming or going, or a new inset, is a new one")
  func edgeChangesOnlyWithThePlacement() {
    let tops: [CGFloat] = [508, 540, 600, 700, 790]
    let dragged = Set(tops.map { MainTabBarLayout.BottomEdge(windowInset: 34, screenBottom: 844, keyboardTop: $0).isKeyboardUp })
    #expect(dragged == [true])
    let first = MainTabBarLayout.BottomEdge(windowInset: 34, screenBottom: 844, keyboardTop: 508)
    #expect(tops.allSatisfy { MainTabBarLayout.BottomEdge(windowInset: 34, screenBottom: 844, keyboardTop: $0) == first })
    #expect(MainTabBarLayout.BottomEdge(windowInset: 34, screenBottom: 844, keyboardTop: 810) != first, "gone")
    #expect(MainTabBarLayout.BottomEdge(windowInset: 21, screenBottom: 844, keyboardTop: 508) != first, "a new inset")
  }

  @Test("the bar shows once the edge is read and while no keyboard is up")
  func showsBar() {
    #expect(!MainTabBarLayout.showsBar(nil), "before the first reading: hidden, never placed from a guess")
    #expect(MainTabBarLayout.showsBar(MainTabBarLayout.BottomEdge(windowInset: 34, isKeyboardUp: false)))
    #expect(MainTabBarLayout.showsBar(MainTabBarLayout.BottomEdge(windowInset: 0, isKeyboardUp: false)))
    #expect(!MainTabBarLayout.showsBar(MainTabBarLayout.BottomEdge(windowInset: 34, isKeyboardUp: true)))
  }

  @Test("the bar's place never depends on a keyboard: only the screen's own inset sets it",
        arguments: [CGFloat(34), 21, 0])
  func placeIgnoresKeyboard(containerInset: CGFloat) {
    // Whatever the keyboard does, the bar is placed from the inset that ignores it: the same gap.
    let gap = MainTabBarLayout.bottomGap(safeAreaBottom: containerInset)
    #expect(gap <= 24, "a bar floating higher than the Home indicator's inset is the mid-screen bug")
    #expect(gap >= MainTabBarLayout.minimumBottomClearance)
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

  /// Review of #117, 10 Dec 2026: the pill is drawn at the glass's measured height, but the screens
  /// cleared the assumed 62 pt. They now clear the height the bar is drawn at.
  @Test("the clearance follows the bar's measured height, point for point", arguments: [CGFloat(34), 0])
  func clearanceFollowsMeasuredHeight(safeArea: CGFloat) {
    let assumed = MainTabBarLayout.scrollClearance(safeAreaBottom: safeArea)
    #expect(MainTabBarLayout.scrollClearance(safeAreaBottom: safeArea, barHeight: MainTabBarLayout.barHeight) == assumed)
    #expect(MainTabBarLayout.scrollClearance(safeAreaBottom: safeArea, barHeight: 70) == assumed + 8)
    #expect(MainTabBarLayout.scrollClearance(safeAreaBottom: safeArea, barHeight: 56) == assumed - 6)
    // A height that is no bar is the assumed one.
    for nonsense in [CGFloat.nan, .infinity, 0, -10] {
      #expect(MainTabBarLayout.scrollClearance(safeAreaBottom: safeArea, barHeight: nonsense) == assumed)
    }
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
