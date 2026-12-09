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

  /// Owner, 9 Dec 2026: after going back from a form the bar floated mid-screen over Home's rows,
  /// with empty space below it. Its position came from a bottom inset that is only stored while a
  /// keyboard notification says no keyboard is up; the notifications (which also fire for a sheet's
  /// keyboard) race the layout, so an inset that still held the keyboard's height was kept. The
  /// keyboard is now read from geometry alone: the screen's inset, less that of a view ignoring it.
  @Test("the keyboard is what the screen's inset has beyond the inset that ignores it")
  func keyboardFromGeometry() {
    #expect(MainTabBarLayout.keyboardOverlap(fullInset: 34, containerInset: 34) == 0)
    #expect(MainTabBarLayout.keyboardOverlap(fullInset: 336, containerInset: 34) == 302)
    #expect(MainTabBarLayout.keyboardOverlap(fullInset: 216, containerInset: 0) == 216)
    // Never negative, and nothing believable means no keyboard.
    #expect(MainTabBarLayout.keyboardOverlap(fullInset: 20, containerInset: 34) == 0)
    #expect(MainTabBarLayout.keyboardOverlap(fullInset: .nan, containerInset: 34) == 0)
    #expect(MainTabBarLayout.keyboardOverlap(fullInset: 336, containerInset: .infinity) == 0)
    #expect(!MainTabBarLayout.isKeyboardUp(fullInset: 34, containerInset: 34))
    #expect(!MainTabBarLayout.isKeyboardUp(fullInset: 34.5, containerInset: 34), "a rounding wobble is not a keyboard")
    #expect(MainTabBarLayout.isKeyboardUp(fullInset: 336, containerInset: 34))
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
