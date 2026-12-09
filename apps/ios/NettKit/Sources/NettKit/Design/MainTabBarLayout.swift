import CoreGraphics

/// The floating tab row's dimensions: the pill of tabs, the detached Add circle beside it, and how
/// far content scrolls to clear them (owner, UI3; aligned and unsqueezed, 9 Dec 2026).
///
/// The pill is the system's tab bar, so its glass, its selection and the Liquid Glass bubble that
/// follows a finger across the tabs are the system's. The system draws that glass inside the bar's
/// frame, not on it: `systemBarFrame` places the bar so the glass lands on the pill's slot. Add is a
/// circle of the glass's height on the same centre line.
public enum MainTabBarLayout {
  /// The pill's height and Add's diameter: the height of the system bar's glass (measured on an
  /// iPhone 14 Pro, 9 Dec 2026). The app replaces it with the height it measures.
  public static let barHeight: CGFloat = 62
  public static let gap: CGFloat = 12
  public static let sideMargin: CGFloat = 16
  public static let addLabel = "Add"

  /// Empty space between the last scrolled row and the top of the bar.
  public static let contentClearance = ControlSpacing.medium
  /// The least the bar keeps from the screen's bottom edge (a phone with a Home button, landscape).
  public static let minimumBottomClearance: CGFloat = 12
  /// How far into the Home indicator's inset the bar sits, as the system's floating bars do. The
  /// indicator itself (the lowest 13 pt or so) stays clear.
  public static let homeIndicatorOverlap: CGFloat = 10

  /// The frame, in the slot's coordinates, to give a system tab bar so the glass it draws lands
  /// exactly on the slot. `glass` is where a bar of `barSize` drew its glass, in the bar's own
  /// coordinates; the bar keeps the same margins around it at any width.
  ///
  /// With nothing believable to measure, the bar takes the slot's width at its own height.
  public static func systemBarFrame(slot: CGSize, barSize: CGSize, glass: CGRect?) -> CGRect {
    let height = barSize.height.isFinite && barSize.height > 0 ? barSize.height : slot.height
    let plain = CGRect(x: 0, y: 0, width: slot.width, height: height)
    guard let glass, !glass.isNull, !glass.isEmpty,
      [glass.minX, glass.minY, glass.width, glass.height, barSize.width].allSatisfy(\.isFinite),
      glass.minX >= 0, glass.minY >= 0, glass.maxX <= barSize.width, glass.maxY <= height
    else { return plain }
    let leading = glass.minX
    let trailing = barSize.width - glass.maxX
    return CGRect(x: -leading, y: -glass.minY, width: slot.width + leading + trailing, height: height)
  }

  /// Less than this between the two insets is layout rounding, not a keyboard.
  static let keyboardThreshold: CGFloat = 1

  /// How much of the screen's bottom inset is the keyboard: `fullInset` (a view that keeps the
  /// keyboard's safe area) less `containerInset` (a view that ignores it). Both come from one layout
  /// pass, so the two can never disagree the way a keyboard notification and a layout can.
  public static func keyboardOverlap(fullInset: CGFloat, containerInset: CGFloat) -> CGFloat {
    guard fullInset.isFinite, containerInset.isFinite else { return 0 }
    return max(0, fullInset - containerInset)
  }

  /// Whether a keyboard covers the bottom of the screen (the bar steps aside while it does).
  public static func isKeyboardUp(fullInset: CGFloat, containerInset: CGFloat) -> Bool {
    keyboardOverlap(fullInset: fullInset, containerInset: containerInset) > keyboardThreshold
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
