import SwiftUI

/// The owner's navigation (UI3): one glass pill with Home · Timeline · Questions · More and a
/// separate glass Add circle on the same centre line, the same height.
///
/// Drawn here, not by a system tab bar: a standalone `UITabBar` insets and positions its own glass
/// inside whatever frame it is given, so the pill came out narrower than its space and above
/// Add's centre (owner, 9 Dec 2026). Every size is `MainTabBarLayout`'s.
///
/// The glass itself is the caller's (`surface`): Liquid Glass is the platform's material, and a
/// view inside it draws nothing off-screen, so the tests give a plain fill and measure the shapes.
///
/// One touch owns the pill: the capsule follows the finger across the tabs and the tab under it
/// is chosen on release (a tap is the same touch without the slide). Each tab is its own
/// accessibility element with the button and selected traits, so VoiceOver, Voice Control and
/// Switch Control choose a tab directly.
public struct MainTabBarRow: View {
  public struct Colors: Sendable {
    /// The selected tab, Add's plus, and the badge.
    public let accent: Color
    /// The count on the badge.
    public let onAccent: Color
    /// Tabs that are not selected.
    public let text: Color
    /// The capsule behind the selected tab.
    public let selection: Color

    public init(accent: Color, onAccent: Color, text: Color, selection: Color) {
      self.accent = accent
      self.onAccent = onAccent
      self.text = text
      self.selection = selection
    }
  }

  /// The two things that sit on a material.
  public enum Part: Sendable {
    case tabs, add

    public var shape: AnyShape {
      switch self {
      case .tabs: AnyShape(.capsule)
      case .add: AnyShape(.circle)
      }
    }
  }

  /// Puts the pill or Add on its material, in `part.shape` (the app: Liquid Glass).
  public typealias Surface = (_ content: AnyView, _ part: Part) -> AnyView

  let selection: Router.Tab
  let questionsBadge: Int
  let colors: Colors
  let surface: Surface
  let select: (Router.Tab) -> Void
  let add: () -> Void

  /// The tab under the finger while the pill is touched.
  @State private var touched: Int?
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  public init(
    selection: Router.Tab, questionsBadge: Int, colors: Colors, surface: @escaping Surface,
    select: @escaping (Router.Tab) -> Void, add: @escaping () -> Void
  ) {
    self.selection = selection
    self.questionsBadge = questionsBadge
    self.colors = colors
    self.surface = surface
    self.select = select
    self.add = add
  }

  public var body: some View {
    HStack(spacing: MainTabBarLayout.gap) {
      pill
      addButton
    }
    .padding(.horizontal, MainTabBarLayout.sideMargin)
    .frame(height: MainTabBarLayout.barHeight)
  }

  // MARK: The pill

  private var pill: some View {
    surface(AnyView(tabs.frame(maxWidth: .infinity)), .tabs)
      .accessibilityElement(children: .contain)
      .accessibilityAddTraits(.isTabBar)
  }

  private var tabs: some View {
    let tabs = Router.Tab.allCases
    let shown = touched ?? tabs.firstIndex(of: selection) ?? 0
    return GeometryReader { proxy in
      let slot = MainTabBarLayout.slotWidth(pillWidth: proxy.size.width, count: tabs.count)
      ZStack(alignment: .leading) {
        Capsule()
          .fill(colors.selection)
          .frame(width: slot)
          .offset(x: CGFloat(shown) * slot)
          .animation(reduceMotion ? nil : .snappy(duration: 0.25), value: shown)
        HStack(spacing: 0) {
          ForEach(Array(tabs.enumerated()), id: \.element) { index, tab in
            item(tab, isShown: index == shown).frame(width: slot)
          }
        }
      }
      .padding(MainTabBarLayout.pillInset)
      .frame(width: proxy.size.width, height: proxy.size.height)
      .contentShape(.capsule)
      .gesture(touch(pillWidth: proxy.size.width, tabs: tabs))
    }
  }

  /// One tab: its filled symbol over its name, at the system tab bar's fixed sizes (a long press
  /// shows it in the Large Content Viewer at accessibility text sizes).
  private func item(_ tab: Router.Tab, isShown: Bool) -> some View {
    VStack(spacing: 2) {
      Image(systemName: tab.systemImage)
        .symbolVariant(.fill)
        .font(.system(size: MainTabBarLayout.iconSize, weight: .semibold))
        .frame(width: 30, height: 26)
        .overlay(alignment: .topLeading) {
          if tab == .questions { badge }
        }
      Text(tab.title)
        .font(.system(size: MainTabBarLayout.titleSize, weight: .semibold))
        .lineLimit(1)
        .minimumScaleFactor(0.8)
    }
    .foregroundStyle(isShown ? colors.accent : colors.text)
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(tab.title)
    .accessibilityValue(tab == .questions ? MainTabBarLayout.badgeSpoken(questionsBadge) ?? "" : "")
    .accessibilityAddTraits(tab == selection ? [.isButton, .isSelected] : .isButton)
    .accessibilityAction { select(tab) }
    .accessibilityIdentifier("nett-tab-\(tab)")
    .accessibilityShowsLargeContentViewer {
      Label(tab.title, systemImage: tab.systemImage)
    }
  }

  /// The open questions, on the icon's top trailing corner.
  @ViewBuilder private var badge: some View {
    if let text = MainTabBarLayout.badgeText(questionsBadge) {
      Text(text)
        .font(.system(size: 11, weight: .bold))
        .monospacedDigit()
        .foregroundStyle(colors.onAccent)
        .padding(.horizontal, 5)
        .frame(minWidth: 18, minHeight: 18)
        .background(colors.accent, in: .capsule)
        .fixedSize()
        .offset(x: 17, y: -5)
    }
  }

  private func touch(pillWidth: CGFloat, tabs: [Router.Tab]) -> some Gesture {
    DragGesture(minimumDistance: 0, coordinateSpace: .local)
      .onChanged { value in
        touched = slot(at: value.location, pillWidth: pillWidth, count: tabs.count)
      }
      .onEnded { value in
        touched = nil
        guard let index = slot(at: value.location, pillWidth: pillWidth, count: tabs.count) else { return }
        select(tabs[index])
      }
  }

  private func slot(at location: CGPoint, pillWidth: CGFloat, count: Int) -> Int? {
    guard MainTabBarLayout.keepsTouch(y: location.y) else { return nil }
    return MainTabBarLayout.slotIndex(x: location.x, pillWidth: pillWidth, count: count)
  }

  // MARK: Add

  private var addButton: some View {
    let button = Button(action: add) {
      Image(systemName: "plus")
        .font(.system(size: 22, weight: .semibold))
        .foregroundStyle(colors.accent)
        .frame(width: MainTabBarLayout.barHeight, height: MainTabBarLayout.barHeight)
        .contentShape(.circle)
    }
    .buttonStyle(.plain)
    return surface(AnyView(button), .add)
        .accessibilityLabel(MainTabBarLayout.addLabel)
      .accessibilityShowsLargeContentViewer {
        Label(MainTabBarLayout.addLabel, systemImage: "plus")
      }
  }
}
