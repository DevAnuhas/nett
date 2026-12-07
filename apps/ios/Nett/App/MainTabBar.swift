import NettKit
import SwiftUI
import UIKit

/// The four destinations and the separate Add action in UI3.
struct MainTabBar: View {
  let router: Router
  let questionsBadge: Int

  var body: some View {
    HStack(alignment: .bottom, spacing: MainTabBarLayout.gap) {
      SystemTabBar(selection: router.tab, questionsBadge: questionsBadge, select: router.select)
        .frame(maxWidth: .infinity)
        .frame(height: MainTabBarLayout.height)

      Button(action: router.showAdd) {
        Image(systemName: "plus")
          .font(.title2.weight(.semibold))
          .dynamicTypeSize(...DynamicTypeSize.large)
          .foregroundStyle(Color.palette.accent)
          .frame(width: MainTabBarLayout.height, height: MainTabBarLayout.height)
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

/// Standalone UIKit tab bar. UIKit manages its gesture, selection indicator and accessibility.
/// SwiftUI keeps the view mounted and forwards committed selections to the router.
private struct SystemTabBar: UIViewRepresentable {
  let selection: Router.Tab
  let questionsBadge: Int
  let select: (Router.Tab) -> Void

  func makeUIView(context: Context) -> UITabBar {
    let bar = UITabBar()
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
    return bar
  }

  func updateUIView(_ bar: UITabBar, context: Context) {
    context.coordinator.select = select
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
