import Foundation
import Observation
import SwiftUI

/// Every place the app can go (docs/ios/ARCHITECTURE.md §10.1). Screens navigate with
/// `router.open(.transaction(id: …))`; the shell decides whether that is a tab switch, a push in the
/// current tab, or a sheet. PINNED names: add cases, never rename them.
public enum AppRoute: Hashable, Sendable {
  // Tabs
  case home
  case timeline
  case questions(focus: String?)
  case more
  // Sheets
  /// The Add sheet: what the + beside the tab bar opens. A sheet, never a tab (owner, UI3).
  case add
  case transaction(id: String)
  case addAccount
  case cashCount(accountId: String?)
  case importFile
  /// Import statement from an account: the import sheet with that account chosen.
  case importFileFor(accountId: String)
  /// A statement opened in Nett from Files or Mail ("Open in Nett"): the import sheet on that file.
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
  /// Settings → Tracking from: the first day Nett counts.
  case trackFrom
  /// Settings → Start over.
  case startOver
  /// Settings → Delete account.
  case deleteAccount
  /// Settings → AI: the switch and the disclosure.
  case aiSettings
  /// Settings → What Nett remembers.
  case memory

  /// How `open` treats the route.
  public enum Kind: Sendable { case tab, sheet, push }

  public var kind: Kind {
    switch self {
    case .home, .timeline, .questions, .more: .tab
    case .add, .transaction, .addAccount, .cashCount, .importFile, .importFileFor, .importFileAt: .sheet
    case .addSpend: .sheet
    case .timelineFiltered, .account, .accounts, .importList, .importResult, .spending, .people, .person, .plan, .rules, .settings,
      .textCapture, .passkeys, .devices, .agents, .activityLog, .notifications, .trackFrom, .startOver,
      .deleteAccount, .aiSettings, .memory:
      .push
    }
  }
}

extension AppRoute: Identifiable {
  /// Sheets are presented with `.sheet(item:)`.
  public var id: Self { self }
}

/// Navigation state for the tab bar, each tab's stack and the presented sheet (shell).
///
/// The tab bar has exactly four destinations (owner, UI3, 4 Dec 2026): Home · Timeline · Questions
/// · More, in the web's order (`apps/web/src/lib/nav.ts`, `TAB_START` + `TAB_END`, then More). Add
/// is not one of them: the + beside the bar is a button that opens the Add sheet (`open(.add)`), so
/// it can never be the selected tab and closing the sheet leaves the tab that was showing.
@MainActor
@Observable
public final class Router {
  /// The tab bar's destinations, in order. There is no Add tab (`open(.add)` is a sheet).
  public enum Tab: Hashable, CaseIterable, Sendable {
    case home, timeline, questions, more

    /// The tab's name, shown under its icon and spoken by VoiceOver (the web's labels).
    public var title: String {
      switch self {
      case .home: "Home"
      case .timeline: "Timeline"
      case .questions: "Questions"
      case .more: "More"
      }
    }

    /// The tab's SF Symbol.
    public var systemImage: String {
      switch self {
      case .home: "house"
      case .timeline: "list.bullet.rectangle"
      case .questions: "questionmark.bubble"
      case .more: "ellipsis.circle"
      }
    }
  }

  public var tab: Tab = .home
  public var paths: [Tab: [AppRoute]] = [:]
  public var sheet: AppRoute?
  /// The question Questions should open on (`.questions(focus:)`, a notification, a deep link).
  public var questionsFocus: String?

  public init() {}

  /// Opens a route: a tab switch, a sheet, or a push onto the current tab's stack. A sheet (Add
  /// among them) never changes the selected tab.
  public func open(_ route: AppRoute) {
    switch route.kind {
    case .tab:
      if case .questions(let focus) = route { questionsFocus = focus }
      tab = Self.tab(for: route)
    case .sheet:
      sheet = route
    case .push:
      paths[tab, default: []].append(route)
    }
  }

  /// The + beside the tab bar: the Add sheet over the tab that is showing.
  public func showAdd() {
    open(.add)
  }

  /// A tab chosen in the tab bar. Choosing the tab already shown goes back to its root.
  public func select(_ chosen: Tab) {
    if chosen == tab {
      paths[chosen] = []
    } else {
      // Leaving Questions forgets the question it was opened on.
      if tab == .questions { questionsFocus = nil }
      tab = chosen
    }
  }

  /// The stack of one tab, for `NavigationStack(path:)`.
  public func path(for tab: Tab) -> Binding<[AppRoute]> {
    Binding(get: { self.paths[tab] ?? [] }, set: { self.paths[tab] = $0 })
  }

  /// A deep link, a notification or a widget: the place, from a clean start. (Not an `open`
  /// overload: `DeepLink` and `AppRoute` share case names, and `router.open(.questions(…))` must
  /// stay unambiguous for every screen.)
  public func follow(_ link: DeepLink) {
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
  public func reset() {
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
