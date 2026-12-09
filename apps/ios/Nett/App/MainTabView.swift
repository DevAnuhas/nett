import NettKit
import SwiftUI
import UIKit

/// The owner's navigation (§10.1; UI3, 4 Dec 2026): one pill with Home · Timeline · Questions ·
/// More, and a separate circular + beside it that opens the Add sheet. The + is a button, not a
/// tab: the tab that was showing stays selected, and is there again when the sheet closes.
///
/// The bar floats over the screens (owner, 9 Dec 2026): each screen runs to the bottom edge and
/// scrolls under the glass, with nothing drawn behind the bar (D-126). A screen's own safe area
/// grows by the bar's height, so its last row scrolls clear.
struct MainTabView: View {
  @Environment(ShellContext.self) private var shell
  /// The keyboard covers the bar; while it is up the bar steps aside and screens give its space back.
  @State private var keyboardShown = false
  /// The screen's bottom safe area without the keyboard: 0 on an iPhone with a Home button.
  @State private var bottomSafeArea: CGFloat = 0

  var body: some View {
    let router = shell.router
    let clearance = keyboardShown ? 0 : MainTabBarLayout.scrollClearance(safeAreaBottom: bottomSafeArea)
    TabView(selection: Binding(get: { router.tab }, set: { router.select($0) })) {
      ForEach(Router.Tab.allCases, id: \.self) { tab in
        Tab(tab.title, systemImage: tab.systemImage, value: tab) {
          stack(tab, clearance: clearance)
        }
      }
    }
    .overlay(alignment: .bottom) {
      if !keyboardShown {
        MainTabBar(router: router, questionsBadge: shell.questionsBadge)
          .padding(.bottom, MainTabBarLayout.bottomGap(safeAreaBottom: bottomSafeArea))
          // Measured from the screen's edge, and still: it does not ride the keyboard down.
          .ignoresSafeArea(.container, edges: .bottom)
          .ignoresSafeArea(.keyboard, edges: .bottom)
      }
    }
    .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { _ in
      keyboardShown = true
    }
    .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in
      keyboardShown = false
    }
    .onGeometryChange(for: CGFloat.self) { $0.safeAreaInsets.bottom } action: { inset in
      // The keyboard is part of the safe area while it is up: keep the screen's own inset.
      if !keyboardShown { bottomSafeArea = inset }
    }
    .routerSheets(router)
    .environment(\.questionsModel, shell.questions)
    .onChange(of: router.sheet) { _, sheet in
      // A sheet that added, imported or counted may have changed the questions.
      if sheet == nil { Task { await shell.refreshQuestions() } }
    }
  }

  /// Keep each tab's navigation path independent and keep Undo above the tab bar.
  private func stack(_ tab: Router.Tab, clearance: CGFloat) -> some View {
    NavigationStack(path: shell.router.path(for: tab)) {
      root(tab)
        .underTabBar(clearance: clearance)
        .navigationDestination(for: AppRoute.self) {
          RouteDestination(route: $0).underTabBar(clearance: clearance)
        }
    }
    .toolbarVisibility(.hidden, for: .tabBar)
    .undoSnackbarHost(shell.undo, bottomClearance: clearance)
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

extension View {
  /// A tab's root or pushed screen under the floating bar: the system's own tab bar stays hidden,
  /// the screen's scroll views inset their content by `clearance` so the last row clears the bar,
  /// and the bottom edge gets no blur or fade (D-126).
  fileprivate func underTabBar(clearance: CGFloat) -> some View {
    safeAreaPadding(.bottom, clearance)
      .scrollEdgeEffectHidden(true, for: .bottom)
      .toolbarVisibility(.hidden, for: .tabBar)
  }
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
