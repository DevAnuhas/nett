import Testing

@testable import NettKit

/// The shell's navigation state (docs/ios/ARCHITECTURE.md §10.1). Owner, UI3 (4 Dec 2026): the tab
/// bar has exactly four destinations, and the + beside it opens the Add sheet without ever being
/// the selected tab.
@MainActor
@Suite("Shell: the router (tabs, stacks, sheets)")
struct RouterTests {
  @Test("exactly four destinations, in the web's order, with their names and symbols")
  func fourTabs() {
    #expect(Router.Tab.allCases == [.home, .timeline, .questions, .more])
    #expect(Router.Tab.allCases.map(\.title) == ["Home", "Timeline", "Questions", "More"])
    #expect(
      Router.Tab.allCases.map(\.systemImage) == [
        "house", "list.bullet.rectangle", "questionmark.bubble", "ellipsis.circle",
      ])
  }

  @Test("+ opens Add over the tab that is showing, from every tab", arguments: Router.Tab.allCases)
  func addKeepsTheTab(_ tab: Router.Tab) {
    let router = Router()
    router.select(tab)
    router.showAdd()
    #expect(router.sheet == .add)
    #expect(router.tab == tab)
  }

  @Test("closing Add leaves the tab that was showing, its stack untouched", arguments: Router.Tab.allCases)
  func dismissReturns(_ tab: Router.Tab) {
    let router = Router()
    router.select(tab)
    router.open(.rules)
    router.showAdd()
    router.sheet = nil  // the sheet's dismissal, as `.sheet(item:)` writes it
    #expect(router.tab == tab)
    #expect(router.paths[tab] == [.rules])
  }

  @Test("Add is a sheet, never a tab or a page")
  func addIsASheet() {
    #expect(AppRoute.add.kind == .sheet)
    #expect(AppRoute.addSpend.kind == .sheet)
    let router = Router()
    router.open(.add)
    #expect(router.paths.values.allSatisfy { $0.isEmpty })
  }

  @Test("choosing another tab switches; choosing the one showing goes back to its root")
  func select() {
    let router = Router()
    router.open(.settings)
    router.select(.timeline)
    #expect(router.tab == .timeline)
    #expect(router.paths[.home] == [.settings])  // the other tab keeps its place
    router.open(.accounts)
    router.select(.timeline)
    #expect(router.paths[.timeline] == [])
  }

  @Test("a pushed route goes onto the tab that is showing")
  func push() {
    let router = Router()
    router.select(.more)
    router.open(.settings)
    router.open(.passkeys)
    #expect(router.paths[.more] == [.settings, .passkeys])
    #expect(router.paths[.home] == nil)
  }

  @Test("AI and What Nett remembers push inside Settings, never a sheet or a tab")
  func aiRoutes() {
    #expect(AppRoute.aiSettings.kind == .push && AppRoute.memory.kind == .push)
    let router = Router()
    router.select(.more)
    router.open(.settings)
    router.open(.aiSettings)
    router.open(.memory)
    #expect(router.paths[.more] == [.settings, .aiSettings, .memory])
    #expect(router.sheet == nil && router.tab == .more)
  }

  @Test("leaving Questions forgets its focus; opening it on a question keeps it")
  func questionsFocus() {
    let router = Router()
    router.open(.questions(focus: "q-1"))
    #expect(router.tab == .questions)
    #expect(router.questionsFocus == "q-1")
    router.showAdd()
    #expect(router.questionsFocus == "q-1")  // Add over Questions keeps the question
    router.sheet = nil
    router.select(.home)
    #expect(router.questionsFocus == nil)
  }

  @Test("links open their place from a clean start, Add's quick action as a sheet")
  func follow() {
    let router = Router()
    router.showAdd()
    router.follow(.importResult(id: "imp-1"))
    #expect(router.sheet == nil)
    #expect(router.tab == .more)
    #expect(router.paths[.more] == [.importList, .importResult(id: "imp-1")])

    router.follow(.addSpend)
    #expect(router.sheet == .addSpend)
    #expect(router.tab == .more)

    router.follow(.timeline(transaction: "tx-1"))
    #expect(router.tab == .timeline)
    #expect(router.sheet == .transaction(id: "tx-1"))
  }

  @Test("sign-out resets every tab, sheet and focus")
  func reset() {
    let router = Router()
    router.open(.questions(focus: "q-2"))
    router.open(.rules)
    router.showAdd()
    router.reset()
    #expect(router.tab == .home)
    #expect(router.paths.isEmpty)
    #expect(router.sheet == nil)
    #expect(router.questionsFocus == nil)
  }

  @Test("a stack's binding reads and writes that tab's path only")
  func pathBinding() {
    let router = Router()
    let timeline = router.path(for: .timeline)
    timeline.wrappedValue = [.accounts]
    #expect(router.paths[.timeline] == [.accounts])
    #expect(router.path(for: .home).wrappedValue == [])
  }
}
