import NettKit
import SwiftUI
import UIKit

/// The owner's navigation (UI3): one pill with Home · Timeline · Questions · More and a separate
/// circular Add beside it, the same height on the same centre line.
///
/// The pill is the system's tab bar, so its glass, its selection and the Liquid Glass bubble that
/// lifts under a finger and follows it across the tabs are the system's own (owner, 9 Dec 2026;
/// BUILDER-RULES: Liquid Glass comes from the system components). The system draws that glass
/// inside the bar's frame, not on it, so `TabPillHost` places the bar for the glass to fill the
/// pill's slot exactly, and Add takes the glass's measured height.
struct MainTabBar: View {
  let router: Router
  let questionsBadge: Int
  /// The height of the system bar's glass, once the bar has drawn it. Owned by `MainTabView`, which
  /// clears the screens by the same height.
  @Binding var barHeight: CGFloat

  var body: some View {
    HStack(spacing: MainTabBarLayout.gap) {
      SystemTabPill(selection: router.tab, questionsBadge: questionsBadge, select: router.select) { height in
        if abs(height - barHeight) > 0.5 { barHeight = height }
      }
      .frame(maxWidth: .infinity)
      .frame(height: barHeight)

      Button(action: router.showAdd) {
        Image(systemName: "plus")
          .font(.title2.weight(.semibold))
          .dynamicTypeSize(...DynamicTypeSize.large)
          .foregroundStyle(Color.palette.accent)
          .frame(width: barHeight, height: barHeight)
          .contentShape(.circle)
      }
      .buttonStyle(.plain)
      .glassEffect(.regular.interactive(), in: .circle)
      .accessibilityLabel(MainTabBarLayout.addLabel)
      .accessibilityShowsLargeContentViewer {
        Label(MainTabBarLayout.addLabel, systemImage: "plus")
      }
    }
    .padding(.horizontal, MainTabBarLayout.sideMargin)
  }
}

/// The system tab bar as the pill. UIKit owns the touch, the selection and its bubble, the badge
/// and accessibility; SwiftUI forwards the chosen tab to the router and keeps the bar in step.
private struct SystemTabPill: UIViewRepresentable {
  let selection: Router.Tab
  let questionsBadge: Int
  let select: (Router.Tab) -> Void
  /// Told the height of the glass whenever the bar draws it at a new one.
  let glassHeight: (CGFloat) -> Void

  func makeUIView(context: Context) -> TabPillHost {
    let host = TabPillHost()
    let bar = host.bar
    bar.delegate = context.coordinator
    bar.tintColor = UIColor(Color.palette.accent)
    bar.unselectedItemTintColor = UIColor(Color.palette.textPrimary)
    bar.items = Router.Tab.allCases.enumerated().map { index, tab in
      let image = UIImage(systemName: tab.systemImage + ".fill") ?? UIImage(systemName: tab.systemImage)
      let item = UITabBarItem(title: tab.title, image: image, tag: index)
      item.accessibilityIdentifier = "nett-tab-\(tab)"
      if tab == .questions {
        item.badgeColor = UIColor(Color.palette.accent)
        let badgeText: [NSAttributedString.Key: Any] = [.foregroundColor: UIColor(Color.palette.onAccent)]
        item.setBadgeTextAttributes(badgeText, for: .normal)
        item.setBadgeTextAttributes(badgeText, for: .selected)
      }
      return item
    }
    return host
  }

  func updateUIView(_ host: TabPillHost, context: Context) {
    context.coordinator.select = select
    host.glassHeight = glassHeight
    let bar = host.bar
    guard let items = bar.items else { return }
    for (tab, item) in zip(Router.Tab.allCases, items) {
      if tab == .questions {
        let badge = MainTabBarLayout.badgeText(questionsBadge)
        if item.badgeValue != badge { item.badgeValue = badge }
        let spoken = MainTabBarLayout.badgeSpoken(questionsBadge)
        if item.accessibilityValue != spoken { item.accessibilityValue = spoken }
      }
      if tab == selection, bar.selectedItem !== item { bar.selectedItem = item }
    }
  }

  /// The slot SwiftUI offers: all its width, at the height the row gives the pill.
  func sizeThatFits(_ proposal: ProposedViewSize, uiView: TabPillHost, context: Context) -> CGSize? {
    guard let width = proposal.width, width.isFinite else { return nil }
    return CGSize(width: width, height: proposal.height ?? MainTabBarLayout.barHeight)
  }

  func makeCoordinator() -> Coordinator { Coordinator(select: select) }

  @MainActor
  final class Coordinator: NSObject, UITabBarDelegate {
    var select: (Router.Tab) -> Void

    init(select: @escaping (Router.Tab) -> Void) { self.select = select }

    func tabBar(_ tabBar: UITabBar, didSelect item: UITabBarItem) {
      let tabs = Router.Tab.allCases
      guard tabs.indices.contains(item.tag) else { return }
      select(tabs[item.tag])
    }
  }
}

/// Holds the system tab bar so that the glass the bar draws fills this view exactly.
///
/// A tab bar insets its glass from its own frame (on an iPhone 14 Pro: 21 pt at each side, with
/// 21 pt of empty bar under it). Given the pill's slot as its frame, the glass came out narrower
/// than the slot and above its centre. So the bar's frame reaches past this view by the margins it
/// is found to keep (`MainTabBarLayout.systemBarFrame`), measured from the bar itself each layout
/// rather than assumed.
private final class TabPillHost: UIView {
  let bar = UITabBar()
  var glassHeight: ((CGFloat) -> Void)?
  private var reportedHeight: CGFloat?

  override init(frame: CGRect) {
    super.init(frame: frame)
    addSubview(bar)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  override func layoutSubviews() {
    super.layoutSubviews()
    let naturalHeight = bar.sizeThatFits(CGSize(width: bounds.width, height: 0)).height
    // Twice: the glass is measured in the frame the bar was last given, and the margins around it
    // do not depend on the bar's width, so the second placement is exact.
    for _ in 0..<2 {
      let barSize = CGSize(width: bar.bounds.width, height: naturalHeight)
      bar.frame = MainTabBarLayout.systemBarFrame(slot: bounds.size, barSize: barSize, glass: glassFrame)
      bar.layoutIfNeeded()
    }
    reportGlassHeight()
  }

  /// The bar's frame reaches past its glass, over Add's edge and the space under the pill: only
  /// the glass, which fills this view, takes touches.
  override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
    bounds.contains(point)
  }

  /// Where the bar drew its glass, in the bar's coordinates: everything it shows is inside it.
  private var glassFrame: CGRect? {
    let drawn = bar.subviews.filter { !$0.isHidden && $0.alpha > 0 && !$0.frame.isEmpty }
    return drawn.isEmpty ? nil : drawn.reduce(CGRect.null) { $0.union($1.frame) }
  }

  /// Add is drawn as tall as the glass: tell SwiftUI when the bar draws it at a new height. Glass
  /// as tall as the whole bar is not a pill to match (nothing was measured apart from the bar).
  private func reportGlassHeight() {
    guard let height = glassFrame?.height, height.isFinite, height >= ControlSpacing.minimumTarget,
      height < bar.bounds.height, height != reportedHeight
    else { return }
    reportedHeight = height
    // After this layout pass: SwiftUI state must not change while its views are being laid out.
    DispatchQueue.main.async { [weak self] in self?.glassHeight?(height) }
  }
}
