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
  /// The window's bottom inset and the keyboard, read from UIKit (`BottomEdgeReader`); nil until
  /// its first report, while the bar stays hidden.
  @State private var bottomEdge: MainTabBarLayout.BottomEdge?
  /// The height of the pill's glass as `MainTabBar` measured it: the screens clear the bar by the
  /// height it is drawn at, not by the one assumed before it was measured.
  @State private var barHeight = MainTabBarLayout.barHeight

  var body: some View {
    let router = shell.router
    // Never from keyboard notifications (they fire for a sheet's keyboard too and race the
    // layout) and never from a SwiftUI view's inset (one that ignores the keyboard grows by its
    // height): either put the bar in the middle of the screen (owner, 9 Dec 2026).
    let barShown = MainTabBarLayout.showsBar(bottomEdge)
    let windowInset = bottomEdge?.windowInset ?? 0
    let clearance = barShown ? MainTabBarLayout.scrollClearance(safeAreaBottom: windowInset, barHeight: barHeight) : 0
    TabView(selection: Binding(get: { router.tab }, set: { router.select($0) })) {
      ForEach(Router.Tab.allCases, id: \.self) { tab in
        Tab(tab.title, systemImage: tab.systemImage, value: tab) {
          stack(tab, clearance: clearance)
        }
      }
    }
    .background {
      BottomEdgeReader { bottomEdge = $0 }
        .ignoresSafeArea()
        .accessibilityHidden(true)
    }
    .overlay(alignment: .bottom) {
      // Kept mounted while a keyboard covers it, so the system pill keeps its state; hidden from
      // sight, touch and VoiceOver until the keyboard goes, and until the window's edge is first read.
      MainTabBar(router: router, questionsBadge: shell.questionsBadge, barHeight: $barHeight)
        .padding(.bottom, MainTabBarLayout.bottomGap(safeAreaBottom: windowInset))
        // Measured from the screen's edge, and still: it does not ride the keyboard up.
        .ignoresSafeArea(.container, edges: .bottom)
        .ignoresSafeArea(.keyboard, edges: .bottom)
        .opacity(barShown ? 1 : 0)
        .allowsHitTesting(barShown)
        .accessibilityHidden(!barShown)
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
    PaletteList {
      ForEach(Self.items) { item in
        NavigationLink(value: item.route) {
          Label(item.title, systemImage: item.symbol)
        }
      }
    }
    .labelStyle(.row)
    .navigationTitle("More")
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
