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
  // Pushed screens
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
}

/// Navigation state for the tab bar, each tab's stack and the presented sheet. The shell builder
/// owns the implementation; this first version is enough for screens to compile and navigate.
@MainActor
@Observable
final class Router {
  enum Tab: Hashable, CaseIterable { case home, timeline, add, questions, more }

  var tab: Tab = .home
  var paths: [Tab: [AppRoute]] = [:]
  var sheet: AppRoute?

  func open(_ route: AppRoute) {
    switch route {
    case .home: tab = .home
    case .timeline: tab = .timeline
    case .questions: tab = .questions
    case .more: tab = .more
    case .add, .transaction, .addAccount, .cashCount, .importFile: sheet = route
    case .account, .accounts, .importList, .importResult, .spending, .people, .person, .plan, .rules,
      .settings, .textCapture:
      let current = tab == .add ? Tab.home : tab
      paths[current, default: []].append(route)
    }
  }
}
