import NettKit
import SwiftUI
import UIKit

/// The owner's navigation (§10.1; UI3, 4 Dec 2026): one pill with Home · Timeline · Questions ·
/// More, and a separate circular + beside it that opens the Add sheet. The + is a button, not a
/// tab: the tab that was showing stays selected, and is there again when the sheet closes.
///
/// The four tabs are a system `TabView` (each tab its own `NavigationStack`, kept alive, `.task`
/// again when re-shown). Its own tab bar is hidden; every stack shows NettKit's `MainTabBar` as a
/// bottom safe-area bar, so scroll content stops above it and scrolls under it with the system's
/// edge effect, and pushed screens keep it, as they kept the system bar.
struct MainTabView: View {
  @Environment(ShellContext.self) private var shell
  /// While the keyboard is up the bar steps aside, as the system tab bar did (it stayed at the
  /// bottom, under the keyboard); a safe-area bar would ride up on the keyboard instead.
  @State private var keyboardShown = false
  /// The window's bottom safe area: 0 on an iPhone with a Home button, where the bar keeps a gap.
  @State private var bottomSafeArea: CGFloat = 0

  var body: some View {
    let router = shell.router
    TabView(selection: Binding(get: { router.tab }, set: { router.select($0) })) {
      ForEach(Router.Tab.allCases, id: \.self) { tab in
        Tab(tab.title, systemImage: tab.systemImage, value: tab) {
          stack(tab)
        }
      }
    }
    .onGeometryChange(for: CGFloat.self) { $0.safeAreaInsets.bottom } action: { bottomSafeArea = $0 }
    .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { _ in
      keyboardShown = true
    }
    .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in
      keyboardShown = false
    }
    .routerSheets(router)
    .environment(\.questionsModel, shell.questions)
    .onChange(of: router.sheet) { _, sheet in
      // A sheet that added, imported or counted may have changed the questions.
      if sheet == nil { Task { await shell.refreshQuestions() } }
    }
  }

  /// One tab's own stack: its root, every pushed route mapped in one place, Undo above the bar,
  /// the bar below. The system tab bar is hidden on the root and on every pushed screen.
  private func stack(_ tab: Router.Tab) -> some View {
    NavigationStack(path: shell.router.path(for: tab)) {
      root(tab)
        .toolbarVisibility(.hidden, for: .tabBar)
        .navigationDestination(for: AppRoute.self) {
          RouteDestination(route: $0).toolbarVisibility(.hidden, for: .tabBar)
        }
    }
    .toolbarVisibility(.hidden, for: .tabBar)
    .undoSnackbarHost(shell.undo)
    .safeAreaBar(edge: .bottom) {
      if !keyboardShown {
        MainTabBar(
          selection: shell.router.tab, questionsBadge: shell.questionsBadge, colors: .app,
          select: { shell.router.select($0) }, add: { shell.router.showAdd() }
        )
        .padding(.bottom, MainTabBarLayout.bottomPadding(safeAreaBottom: bottomSafeArea))
      }
    }
  }

  @ViewBuilder
  private func root(_ tab: Router.Tab) -> some View {
    switch tab {
    case .home: HomeScreen()
    case .timeline: TimelineScreen()
    case .questions: QuestionsScreen(focus: shell.router.questionsFocus)
    case .more: MoreScreen()
    }
  }
}

extension MainTabBar.Colors {
  /// The bar in the app's palette: the accent for the selected tab, the + and the badge.
  static let app = MainTabBar.Colors(
    accent: Color.palette.accent, onAccent: Color.palette.onAccent, item: Color.palette.textPrimary)
}

/// More: the web's MORE_ITEMS in order (apps/web/src/lib/nav.ts), as a native list.
struct MoreScreen: View {
  struct Item: Identifiable {
    let route: AppRoute
    let title: String
    let symbol: String
    var id: AppRoute { route }
  }

  /// SF Symbols for the web's icons: PROPOSED.
  static let items: [Item] = [
    Item(route: .importList, title: "Import", symbol: "square.and.arrow.down"),
    Item(route: .spending, title: "Spending", symbol: "chart.pie"),
    Item(route: .people, title: "People", symbol: "person.2"),
    Item(route: .plan, title: "Plan", symbol: "target"),
    Item(route: .rules, title: "Rules", symbol: "checklist"),
    Item(route: .settings, title: "Settings", symbol: "gearshape"),
  ]

  var body: some View {
    List(Self.items) { item in
      NavigationLink(value: item.route) {
        Label(item.title, systemImage: item.symbol)
      }
    }
    .navigationTitle("More")
    .scrollContentBackground(.hidden)
    .background(Color.palette.page)
  }
}

#Preview("Tabs") {
  let shell = ShellContext.preview()
  MainTabView().shellEnvironment(shell).task {
    await shell.signInForPreview()
    shell.syncQuestions()
  }
}
#Preview("Tabs, dark") {
  let shell = ShellContext.preview()
  MainTabView().shellEnvironment(shell).preferredColorScheme(.dark).task {
    await shell.signInForPreview()
    shell.syncQuestions()
  }
}
#Preview("Tabs, large text") {
  let shell = ShellContext.preview()
  MainTabView().shellEnvironment(shell).dynamicTypeSize(.accessibility3).task {
    await shell.signInForPreview()
    shell.syncQuestions()
  }
}
#Preview("More, large text") {
  NavigationStack { MoreScreen() }.dynamicTypeSize(.accessibility3)
}
