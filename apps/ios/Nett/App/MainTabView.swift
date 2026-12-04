import NettKit
import SwiftUI

/// The owner's navigation (§10.1, decided 4 Dec): Home · Timeline · centre Add · Questions · More.
/// Add never shows a page: it presents the Add sheet and the previous tab stays selected.
struct MainTabView: View {
  @Environment(ShellContext.self) private var shell

  var body: some View {
    let router = shell.router
    TabView(selection: Binding(get: { router.tab }, set: { router.select($0) })) {
      Tab("Home", systemImage: "house", value: Router.Tab.home) {
        stack(.home) { HomeScreen() }
      }
      Tab("Timeline", systemImage: "list.bullet.rectangle", value: Router.Tab.timeline) {
        stack(.timeline) { TimelineScreen() }
      }
      Tab(value: Router.Tab.add) {
        Color.palette.page
      } label: {
        Label("Add", systemImage: "plus.circle.fill")
      }
      Tab("Questions", systemImage: "questionmark.bubble", value: Router.Tab.questions) {
        stack(.questions) {
          QuestionsScreen(focus: router.questionsFocus)
        }
      }
      .badge(shell.questionsBadge)
      Tab("More", systemImage: "ellipsis.circle", value: Router.Tab.more) {
        stack(.more) { MoreScreen() }
      }
    }
    .routerSheets(router)
    .environment(\.questionsModel, shell.questions)
    .onChange(of: router.sheet) { _, sheet in
      // A sheet that added, imported or counted may have changed the questions.
      if sheet == nil { Task { await shell.refreshQuestions() } }
    }
  }

  /// One tab's own stack, every pushed route mapped in one place, Undo above the tab bar.
  private func stack<Root: View>(_ tab: Router.Tab, @ViewBuilder root: () -> Root) -> some View {
    NavigationStack(path: shell.router.path(for: tab)) {
      root().navigationDestination(for: AppRoute.self) { RouteDestination(route: $0) }
    }
    .undoSnackbarHost(shell.undo)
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
#Preview("More, large text") {
  NavigationStack { MoreScreen() }.dynamicTypeSize(.accessibility3)
}
