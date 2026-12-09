import CoreGraphics

/// Dimensions shared by the native tab control, the detached Add button, and the scroll viewport.
public enum MainTabBarLayout {
  /// Add keeps the same independent touch target even if UIKit requests a taller bar.
  public static let addDiameter: CGFloat = 56
  public static let minimumTabBarHeight: CGFloat = 64
  public static let gap: CGFloat = 12
  public static let sideMargin: CGFloat = 16
  /// Empty space between the scroll viewport and the actual controls.
  public static let contentClearance = ControlSpacing.medium
  /// Clearance below the row when the window has little or no bottom inset.
  public static let minimumBottomClearance: CGFloat = 12
  public static let addLabel = "Add"

  public static let itemSpacing: CGFloat = 2
  public static let iconSize: CGFloat = 22
  public static let titleOffset: CGFloat = 2

  public static func itemWidth(barWidth: CGFloat, itemCount: Int) -> CGFloat {
    guard itemCount > 0, barWidth.isFinite else { return 0 }
    let available = barWidth - CGFloat(itemCount - 1) * itemSpacing
    return max(0, available / CGFloat(itemCount))
  }

  public static func tabBarHeight(preferred: CGFloat) -> CGFloat {
    preferred.isFinite ? max(minimumTabBarHeight, preferred) : minimumTabBarHeight
  }

  public static func bottomPadding(safeAreaBottom: CGFloat) -> CGFloat {
    max(0, minimumBottomClearance - safeAreaBottom)
  }

  public static func badgeText(_ count: Int) -> String? {
    count <= 0 ? nil : count > 99 ? "99+" : String(count)
  }

  public static func badgeSpoken(_ count: Int) -> String? {
    count <= 0 ? nil : "\(count) open"
  }
}
