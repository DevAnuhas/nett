import NettKit
import Observation
import SwiftUI

/// Every place the app can go (docs/ios/ARCHITECTURE.md §10.1). Screens navigate with
/// `router.open(.transaction(id: …))`; the shell decides whether that is a tab switch, a push in the
/// current tab, or a sheet. PINNED names: add cases, never rename them.
enum AppRoute: Hashable, Sendable {
  // Tabs
  case home
  case timeline
  case questions(focus: String?)
  case more
  // Sheets
  case add
  case transaction(id: String)
  case addAccount
  case cashCount(accountId: String?)
  case importFile
  /// Import statement from an account: the import sheet with that account chosen.
  case importFileFor(accountId: String)
  /// A statement opened in nett from Files or Mail ("Open in nett"): the import sheet on that file.
  case importFileAt(URL)
  /// Add, straight on the Spend form (the Home Screen's "Add a spend"); Back shows the choices.
  case addSpend
  // Pushed screens
  /// The timeline narrowed to one account, person or category, with a clearable chip.
  case timelineFiltered(TimelineScope)
  case account(id: String)
  case accounts
  case importList
  case importResult(id: String)
  case spending
  case people
  case person(id: String)
  case plan
  case rules
  case settings
  case textCapture
  // Pushed screens inside Settings (shell)
  case passkeys
  case devices
  case agents
  case activityLog
  case notifications

  /// How `open` treats the route.
  enum Kind { case tab, sheet, push }

  var kind: Kind {
    switch self {
    case .home, .timeline, .questions, .more: .tab
    case .add, .transaction, .addAccount, .cashCount, .importFile, .importFileFor, .importFileAt: .sheet
    case .addSpend: .sheet
    case .timelineFiltered, .account, .accounts, .importList, .importResult, .spending, .people, .person, .plan, .rules, .settings,
      .textCapture, .passkeys, .devices, .agents, .activityLog, .notifications:
      .push
    }
  }
}

extension AppRoute: Identifiable {
  /// Sheets are presented with `.sheet(item:)`.
  var id: Self { self }
}

/// Navigation state for the tab bar, each tab's stack and the presented sheet (shell builder).
@MainActor
@Observable
final class Router {
  enum Tab: Hashable, CaseIterable { case home, timeline, add, questions, more }

  var tab: Tab = .home
  var paths: [Tab: [AppRoute]] = [:]
  var sheet: AppRoute?
  /// The question Questions should open on (`.questions(focus:)`, a notification, a deep link).
  var questionsFocus: String?

  /// Opens a route: a tab switch, a sheet, or a push onto the current tab's stack (Add is a sheet,
  /// never a page: the previous tab stays selected).
  func open(_ route: AppRoute) {
    switch route.kind {
    case .tab:
      if case .questions(let focus) = route { questionsFocus = focus }
      tab = Self.tab(for: route)
    case .sheet:
      sheet = route
    case .push:
      let current = tab == .add ? Tab.home : tab
      paths[current, default: []].append(route)
    }
  }

  /// A tab chosen in the tab bar. Add presents the Add sheet and leaves the selection where it
  /// was; choosing the tab already shown goes back to its root.
  func select(_ chosen: Tab) {
    if chosen == .add {
      open(.add)
    } else if chosen == tab {
      paths[chosen] = []
    } else {
      // Leaving Questions forgets the question it was opened on.
      if tab == .questions { questionsFocus = nil }
      tab = chosen
    }
  }

  /// The stack of one tab, for `NavigationStack(path:)`.
  func path(for tab: Tab) -> Binding<[AppRoute]> {
    Binding(get: { self.paths[tab] ?? [] }, set: { self.paths[tab] = $0 })
  }

  /// A deep link, a notification or a widget: the place, from a clean start. (Not an `open`
  /// overload: `DeepLink` and `AppRoute` share case names, and `router.open(.questions(…))` must
  /// stay unambiguous for every screen.)
  func follow(_ link: DeepLink) {
    sheet = nil
    switch link {
    case .home:
      show(.home, path: [])
    case .questions(let focus):
      questionsFocus = focus
      show(.questions, path: [])
    case .timeline(let transaction):
      show(.timeline, path: [])
      if let transaction { sheet = .transaction(id: transaction) }
    case .cashCount:
      sheet = .cashCount(accountId: nil)
    case .importResult(let id):
      show(.more, path: [.importList, .importResult(id: id)])
    case .textCapture:
      show(.more, path: [.settings, .textCapture])
    case .addSpend:
      sheet = .addSpend
    }
  }

  /// Sign-out: nothing of the last person's navigation survives.
  func reset() {
    tab = .home
    paths = [:]
    sheet = nil
    questionsFocus = nil
  }

  private func show(_ tab: Tab, path: [AppRoute]) {
    self.tab = tab
    paths[tab] = path
  }

  private static func tab(for route: AppRoute) -> Tab {
    switch route {
    case .timeline: .timeline
    case .questions: .questions
    case .more: .more
    default: .home
    }
  }
}
