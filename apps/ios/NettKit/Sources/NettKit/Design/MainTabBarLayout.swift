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

  /// What the bar is placed by: the window's bottom inset (the Home indicator's, or 0) and whether
  /// a keyboard covers the screen above that inset. Read from UIKit (the app's `BottomEdgeReader`):
  /// the window's safe area never includes the keyboard, and the keyboard's layout guide says where
  /// it is. SwiftUI's view insets can't tell them apart: a view that ignores the keyboard extends
  /// under it, so its inset grows by the keyboard's height, and a bar placed from it floated
  /// mid-screen (9 Dec 2026).
  ///
  /// Only these two facts are kept, so two edges are equal exactly when the bar and the screens
  /// would be placed the same: while a keyboard is dragged down, its height changes every frame and
  /// the reader reported each one, though nothing moved until it was gone (review of #117, 10 Dec 2026).
  public struct BottomEdge: Equatable, Sendable {
    /// The Home indicator's inset, or 0: what the bar's gap and the screens' clearance use.
    public let windowInset: CGFloat
    /// Whether a keyboard covers the bottom of the screen (the bar steps aside while it does).
    public let isKeyboardUp: Bool

    public init(windowInset: CGFloat, isKeyboardUp: Bool) {
      self.windowInset = windowInset.isFinite ? max(0, windowInset) : 0
      self.isKeyboardUp = isKeyboardUp
    }

    /// From the window: its bottom inset, its bottom edge, and the top of the keyboard's layout
    /// guide (which sits on the inset when no keyboard is up). A keyboard is up when it covers more
    /// than a point above the inset: less is layout rounding, and nonsense is no keyboard.
    public init(windowInset: CGFloat, screenBottom: CGFloat, keyboardTop: CGFloat) {
      let inset = windowInset.isFinite ? max(0, windowInset) : 0
      let covered = screenBottom.isFinite && keyboardTop.isFinite ? screenBottom - keyboardTop - inset : 0
      self.init(windowInset: inset, isKeyboardUp: covered > 1)
    }
  }

  /// Whether the bar shows: once the window's bottom edge has been read, and while no keyboard is
  /// up. Before the first reading it stays hidden: placed from a guess, it appeared at the least
  /// gap and then jumped to its place (review of #117, 10 Dec 2026).
  public static func showsBar(_ edge: BottomEdge?) -> Bool {
    guard let edge else { return false }
    return !edge.isKeyboardUp
  }

  /// From the screen's bottom edge to the bar's.
  public static func bottomGap(safeAreaBottom: CGFloat) -> CGFloat {
    guard safeAreaBottom.isFinite else { return minimumBottomClearance }
    return max(minimumBottomClearance, safeAreaBottom - homeIndicatorOverlap)
  }

  /// What a screen adds to its bottom safe area so its last row scrolls clear of the bar.
  /// `barHeight` is the height of the pill's glass as the app measured it (the default until then);
  /// a height that is not a believable bar is taken as the default.
  public static func scrollClearance(safeAreaBottom: CGFloat, barHeight: CGFloat = MainTabBarLayout.barHeight) -> CGFloat {
    let safeArea = safeAreaBottom.isFinite ? max(0, safeAreaBottom) : 0
    let bar = barHeight.isFinite && barHeight > 0 ? barHeight : Self.barHeight
    return max(0, bottomGap(safeAreaBottom: safeArea) + bar + contentClearance - safeArea)
  }

  public static func badgeText(_ count: Int) -> String? {
    count <= 0 ? nil : count > 99 ? "99+" : String(count)
  }

  public static func badgeSpoken(_ count: Int) -> String? {
    count <= 0 ? nil : "\(count) open"
  }
}
