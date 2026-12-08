import Testing

@testable import NettKit

@Suite("Design: detached Add and tab bar spacing")
struct MainTabBarLayoutTests {
  @Test("Add has its own target with space between it and the tabs")
  func addTarget() {
    #expect(MainTabBarLayout.height >= ControlSpacing.minimumTarget)
    #expect(MainTabBarLayout.gap >= ControlSpacing.medium)
    #expect(MainTabBarLayout.addLabel == "Add")
  }

  @Test("the bottom gap tops up the safe area to 12 points")
  func bottomPadding() {
    #expect(MainTabBarLayout.bottomPadding(safeAreaBottom: 0) == MainTabBarLayout.minimumBottomClearance)
    #expect(MainTabBarLayout.bottomPadding(safeAreaBottom: 34) == 0)
    #expect(MainTabBarLayout.bottomPadding(safeAreaBottom: 21) == 0)
    #expect(MainTabBarLayout.bottomPadding(safeAreaBottom: 8) == 4)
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
