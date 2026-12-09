import CoreGraphics

/// The floating tab row's dimensions: the pill of tabs, the detached Add circle beside it, and how
/// far content scrolls to clear them (owner, UI3; aligned and unsqueezed, 9 Dec 2026).
///
/// The pill and Add share one height, so they share a centre line and both edges. The pill takes
/// every point the margins, the gap and Add leave, and its slots share that width equally.
public enum MainTabBarLayout {
  /// The pill's height and Add's diameter.
  public static let barHeight: CGFloat = 60
  public static let gap: CGFloat = 12
  public static let sideMargin: CGFloat = 16
  /// Between the pill's edge and the selected tab's capsule, on every side.
  public static let pillInset: CGFloat = 4
  public static let iconSize: CGFloat = 21
  public static let titleSize: CGFloat = 10
  public static let addLabel = "Add"

  /// Empty space between the last scrolled row and the top of the bar.
  public static let contentClearance = ControlSpacing.medium
  /// The least the bar keeps from the screen's bottom edge (a phone with a Home button, landscape).
  public static let minimumBottomClearance: CGFloat = 12
  /// How far into the Home indicator's inset the bar sits, as the system's floating bars do. The
  /// indicator itself (the lowest 13 pt or so) stays clear.
  public static let homeIndicatorOverlap: CGFloat = 10
  /// How far above or below the pill a touch may end and still choose a tab.
  public static let touchSlop: CGFloat = 30

  /// The pill's width in a row `rowWidth` wide.
  public static func pillWidth(rowWidth: CGFloat) -> CGFloat {
    guard rowWidth.isFinite else { return 0 }
    return max(0, rowWidth - 2 * sideMargin - gap - barHeight)
  }

  /// One tab's width: an equal share of the pill inside its inset.
  public static func slotWidth(pillWidth: CGFloat, count: Int) -> CGFloat {
    guard count > 0, pillWidth.isFinite else { return 0 }
    return max(0, (pillWidth - 2 * pillInset) / CGFloat(count))
  }

  /// The tab under a touch at `x` in the pill; past either end, the nearest. Nil when there is
  /// nothing to choose.
  public static func slotIndex(x: CGFloat, pillWidth: CGFloat, count: Int) -> Int? {
    let slot = slotWidth(pillWidth: pillWidth, count: count)
    guard slot > 0, x.isFinite else { return nil }
    let position = ((x - pillInset) / slot).rounded(.down)
    return Int(min(CGFloat(count - 1), max(0, position)))
  }

  /// Whether a touch at `y` in the pill still counts: dragged well off it, it is let go.
  public static func keepsTouch(y: CGFloat) -> Bool {
    y.isFinite && y >= -touchSlop && y <= barHeight + touchSlop
  }

  /// From the screen's bottom edge to the bar's.
  public static func bottomGap(safeAreaBottom: CGFloat) -> CGFloat {
    guard safeAreaBottom.isFinite else { return minimumBottomClearance }
    return max(minimumBottomClearance, safeAreaBottom - homeIndicatorOverlap)
  }

  /// What a screen adds to its bottom safe area so its last row scrolls clear of the bar.
  public static func scrollClearance(safeAreaBottom: CGFloat) -> CGFloat {
    let safeArea = safeAreaBottom.isFinite ? max(0, safeAreaBottom) : 0
    return max(0, bottomGap(safeAreaBottom: safeArea) + barHeight + contentClearance - safeArea)
  }

  public static func badgeText(_ count: Int) -> String? {
    count <= 0 ? nil : count > 99 ? "99+" : String(count)
  }

  public static func badgeSpoken(_ count: Int) -> String? {
    count <= 0 ? nil : "\(count) open"
  }
}
