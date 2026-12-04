import SwiftUI

/// The app's bottom bar (owner, UI3, 4 Dec 2026): one Liquid Glass pill with the four tabs, Home ·
/// Timeline · Questions · More, and beside it, on the same bottom edge with a visible gap, a
/// separate glass circle with a + that opens the Add sheet.
///
/// Why not the system tab bar: iOS 26 lays out a `Tab(role: .search)` as a detached circle, but it
/// stays a tab. UIKit selects it on a tap before a SwiftUI binding can refuse the value, a search
/// tab may turn the bar into a search field, and VoiceOver calls it "tab, 5 of 5". None of that can
/// be ruled out without a device. Here the + is a plain button: it is never selected, never
/// searches, and VoiceOver says "Add, button". The four tabs are still the system `TabView`'s (each
/// its own stack, kept alive, `.task` again when re-shown); the app hides the system bar and shows
/// this one (`MainTabView`).
///
/// Geometry is `MainTabBarLayout` (tested at every phone width). Text never grows past the
/// default size, as in the system tab bar; at accessibility sizes a long press shows the item in
/// the Large Content Viewer, as there. Colours are injected (the app passes its palette), so this
/// view needs neither UIKit nor the asset catalog.
public struct MainTabBar: View {
  public struct Colors: Sendable {
    /// The selected tab, the + symbol and the Questions badge's fill: the app's accent.
    public let accent: Color
    /// The badge's count on the accent.
    public let onAccent: Color
    /// Tabs that are not selected: the app's primary text colour.
    public let item: Color

    public init(accent: Color, onAccent: Color, item: Color) {
      self.accent = accent
      self.onAccent = onAccent
      self.item = item
    }
  }

  let selection: Router.Tab
  let questionsBadge: Int
  let colors: Colors
  let select: (Router.Tab) -> Void
  let add: () -> Void

  /// `questionsBadge` is the count on Questions (groups + singles, as on the web); 0 shows none.
  public init(
    selection: Router.Tab, questionsBadge: Int, colors: Colors, select: @escaping (Router.Tab) -> Void,
    add: @escaping () -> Void
  ) {
    self.selection = selection
    self.questionsBadge = questionsBadge
    self.colors = colors
    self.select = select
    self.add = add
  }

  public var body: some View {
    // Spacing 0: the pill and the circle never melt into one shape; the gap stays visible.
    GlassEffectContainer(spacing: 0) {
      HStack(alignment: .bottom, spacing: MainTabBarLayout.gap) {
        pill
        addButton
      }
    }
    .padding(.horizontal, MainTabBarLayout.sideMargin)
  }

  private var pill: some View {
    HStack(spacing: 0) {
      ForEach(Router.Tab.allCases, id: \.self) { tab in
        MainTabBarItem(
          tab: tab, isSelected: tab == selection, badge: tab == .questions ? questionsBadge : 0, colors: colors
        ) {
          select(tab)
        }
      }
    }
    .padding(MainTabBarLayout.pillPadding)
    .frame(maxWidth: .infinity)
    .frame(height: MainTabBarLayout.height)
    .modifier(BarGlass(shape: .capsule))
    // VoiceOver: "Home, selected, tab, 1 of 4". The + is outside this group, so it is no tab.
    .accessibilityElement(children: .contain)
    .accessibilityAddTraits(.isTabBar)
  }

  private var addButton: some View {
    Button(action: add) {
      Image(systemName: "plus")
        .font(.title2.weight(.semibold))
        .dynamicTypeSize(...MainTabBarLayout.largestTextSize)
        .foregroundStyle(colors.accent)
        .frame(width: MainTabBarLayout.height, height: MainTabBarLayout.height)
        .contentShape(.circle)
    }
    .buttonStyle(.plain)
    .modifier(BarGlass(shape: .circle))
    .accessibilityLabel(MainTabBarLayout.addLabel)
    .accessibilityShowsLargeContentViewer {
      Label(MainTabBarLayout.addLabel, systemImage: "plus")
    }
  }
}

/// Interactive Liquid Glass in `shape` behind the bar's content (the pill, the circle).
private struct BarGlass<S: Shape>: ViewModifier {
  let shape: S
  @Environment(\.mainTabBarDrawsGlass) private var drawsGlass

  @ViewBuilder
  func body(content: Content) -> some View {
    if drawsGlass {
      content.glassEffect(.regular.interactive(), in: shape)
    } else {
      content
    }
  }
}

extension EnvironmentValues {
  /// Off only in `swift test`: `ImageRenderer` on macOS draws no glass, and draws nothing of a view
  /// that carries `.glassEffect`, so render tests turn it off and draw stand-in surfaces behind.
  @Entry var mainTabBarDrawsGlass = true
}

/// One tab in the pill: its symbol over its name, the accent when selected, a count badge on
/// Questions.
private struct MainTabBarItem: View {
  let tab: Router.Tab
  let isSelected: Bool
  let badge: Int
  let colors: MainTabBar.Colors
  let action: () -> Void

  var body: some View {
    Button(action: action) {
      VStack(spacing: 2) {
        Image(systemName: tab.systemImage)
          .symbolVariant(.fill)
          .font(.title3)
          .overlay(alignment: .topTrailing) {
            if let text = MainTabBarLayout.badgeText(badge) {
              Text(text)
                .font(.caption2.weight(.semibold))
                .monospacedDigit()
                .foregroundStyle(colors.onAccent)
                .padding(.horizontal, 4)
                .frame(minWidth: 16, minHeight: 16)
                .background(colors.accent, in: .capsule)
                .fixedSize()
                .alignmentGuide(.top) { $0[VerticalAlignment.center] }
                .alignmentGuide(.trailing) { $0[HorizontalAlignment.center] }
            }
          }
        Text(tab.title)
          .font(.caption2.weight(.medium))
          .lineLimit(1)
          .minimumScaleFactor(MainTabBarLayout.minimumLabelScale)
      }
      .dynamicTypeSize(...MainTabBarLayout.largestTextSize)
      .foregroundStyle(isSelected ? colors.accent : colors.item)
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      .background {
        if isSelected { Capsule().fill(.fill.tertiary) }
      }
      .contentShape(.capsule)
    }
    .buttonStyle(.plain)
    .accessibilityLabel(tab.title)
    .accessibilityValue(MainTabBarLayout.badgeSpoken(badge) ?? "")
    .accessibilityAddTraits(isSelected ? .isSelected : [])
    .accessibilityShowsLargeContentViewer {
      Label(tab.title, systemImage: tab.systemImage)
    }
  }
}

/// The bottom bar's geometry, pure so it can be checked at every phone width: the pill and the
/// circle share a height (so a bottom edge), the gap between them is fixed, and the pill takes the
/// rest of the width.
///
/// `[16 | pill | 12 | circle 56 | 16]`, the circle's diameter equal to the pill's height.
public struct MainTabBarLayout: Equatable, Sendable {
  /// The pill's height and the circle's diameter (≥ 44 pt, the smallest tap target).
  public static let height: CGFloat = 56
  /// The visible space between the pill and the circle.
  public static let gap: CGFloat = 12
  /// From the leading and trailing safe-area edges to the bar.
  public static let sideMargin: CGFloat = 16
  /// Inside the pill, around its four items.
  public static let pillPadding: CGFloat = 4
  /// The least space below the bar on an iPhone with no home indicator (a Home button iPhone SE);
  /// with a home indicator, its own safe area already keeps the bar clear of it.
  public static let minimumBottomClearance: CGFloat = 12
  /// The smallest tap target (Apple's 44 pt).
  public static let minimumTapTarget: CGFloat = 44
  /// The bar's text stops growing here (the default size), as the system tab bar's does; larger
  /// sizes use the Large Content Viewer.
  public static let largestTextSize = DynamicTypeSize.large
  /// A tab name may shrink this far when it does not fit. From 375 pt up every name fits at full
  /// size; at 320 pt (Display Zoom on an iPhone SE) "Questions" needs about 0.98
  /// (`MainTabBarLayoutTests`).
  public static let minimumLabelScale: CGFloat = 0.9
  /// The + button's accessible name.
  public static let addLabel = "Add"

  /// The width the bar is laid out in: the screen's safe-area width.
  public let width: CGFloat
  public let tabCount: Int

  public init(width: CGFloat, tabCount: Int = Router.Tab.allCases.count) {
    self.width = width
    self.tabCount = tabCount
  }

  /// The pill, in the bar's coordinates (y = 0 at the bar's top).
  public var pill: CGRect {
    CGRect(
      x: Self.sideMargin, y: 0, width: width - 2 * Self.sideMargin - Self.gap - Self.height, height: Self.height)
  }

  /// The + circle, right of the pill, on the same bottom edge.
  public var add: CGRect {
    CGRect(x: pill.maxX + Self.gap, y: 0, width: Self.height, height: Self.height)
  }

  /// The width of each tab inside the pill.
  public var itemWidth: CGFloat { (pill.width - 2 * Self.pillPadding) / CGFloat(tabCount) }

  /// The tab at `index`, in the bar's coordinates.
  public func item(_ index: Int) -> CGRect {
    CGRect(
      x: pill.minX + Self.pillPadding + CGFloat(index) * itemWidth, y: Self.pillPadding, width: itemWidth,
      height: Self.height - 2 * Self.pillPadding)
  }

  /// Space added below the bar so it never sits on the screen's bottom edge.
  public static func bottomPadding(safeAreaBottom: CGFloat) -> CGFloat {
    max(0, minimumBottomClearance - safeAreaBottom)
  }

  /// The badge's text: nothing at 0, "99+" past 99 (as on the web).
  public static func badgeText(_ count: Int) -> String? {
    count <= 0 ? nil : count > 99 ? "99+" : String(count)
  }

  /// What VoiceOver adds after the tab's name: "7 open" (the web's words).
  public static func badgeSpoken(_ count: Int) -> String? {
    count <= 0 ? nil : "\(count) open"
  }
}
