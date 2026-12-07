import CoreGraphics

/// The bottom bar's geometry, pure so it can be checked at every phone width: the pill and the
/// circle share a height (so a bottom edge), the gap between them is fixed, and the pill takes the
/// rest of the width.
///
/// `[16 | pill | 12 | circle 56 | 16]`, the circle's diameter equal to the pill's height.
public enum MainTabBarLayout {
  /// The pill's height and the circle's diameter (≥ 44 pt, the smallest tap target).
  public static let height: CGFloat = 56
  /// The visible space between the pill and the circle.
  public static let gap: CGFloat = 12
  /// From the leading and trailing safe-area edges to the bar.
  public static let sideMargin: CGFloat = 16
  /// Clearance below the row when the window has little or no bottom inset.
  public static let minimumBottomClearance: CGFloat = 12
  public static let addLabel = "Add"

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
