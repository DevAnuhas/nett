import NettKit
import SwiftUI

/// Every pushed route mapped to its screen, in one place (each tab's stack and setup use it).
struct RouteDestination: View {
  let route: AppRoute

  var body: some View {
    switch route {
    case .timelineFiltered(let scope): TimelineScreen(scope: scope)
    case .account(let id): AccountDetailScreen(id: id)
    case .accounts: AccountsScreen()
    case .importList: ImportScreen()
    case .importResult(let id): ImportResultScreen(id: id)
    case .spending: SpendingScreen()
    case .people: PeopleScreen()
    case .person(let id): PersonScreen(id: id)
    case .plan: PlanningScreen()
    case .rules: RulesScreen()
    case .settings: SettingsScreen()
    case .textCapture: TextCaptureScreen()
    case .passkeys: PasskeysScreen()
    case .devices: DevicesScreen()
    case .agents: AgentsScreen()
    case .activityLog: ActivityLogScreen()
    case .notifications: NotificationsScreen()
    case .trackFrom: TrackFromScreen()
    case .startOver: StartOverScreen()
    case .deleteAccount: DeleteAccountScreen()
    case .aiSettings: AISettingsScreen()
    case .memory: MemoryScreen()
    case .home, .timeline, .questions, .more, .add, .transaction, .addAccount, .cashCount, .importFile,
      .importFileFor, .importFileAt:
      // Never pushed: `Router.open` turns tabs into a tab switch and sheets into a sheet. A stray
      // value still shows its place rather than a blank page.
      TabOrSheetRedirect(route: route)
    case .addSpend:
      TabOrSheetRedirect(route: route)
    }
  }
}

/// A tab or sheet route that reached a stack: hands it to the router and steps back.
private struct TabOrSheetRedirect: View {
  let route: AppRoute
  @Environment(Router.self) private var router
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    Color.palette.page.onAppear {
      dismiss()
      router.open(route)
    }
  }
}

/// Every sheet route mapped to its screen. All open at full height (`nettSheet`, owner rule UI6);
/// no screen sets detents of its own.
struct SheetDestination: View {
  let route: AppRoute

  var body: some View {
    switch route {
    case .add:
      AddSheet()
    case .addSpend:
      AddSheet(start: .spend)
    case .transaction(let id):
      TransactionDetailSheet(id: id)
    case .addAccount:
      AddAccountSheet()
    case .cashCount(let accountId):
      CashCountSheet(accountId: accountId)
    case .importFile:
      ImportFileSheet()
    case .importFileFor(let accountId):
      ImportFileSheet(accountId: accountId)
    case .importFileAt(let url):
      ImportFileSheet(fileURL: url)
    default:
      // Pushed and tab routes are never sheets (`Router.open`).
      EmptyView()
    }
  }
}

extension View {
  /// Presents `router.sheet`. One host per screen tree (the tabs, or setup).
  func routerSheets(_ router: Router) -> some View {
    modifier(RouterSheets(router: router))
  }
}

private struct RouterSheets: ViewModifier {
  @Bindable var router: Router
  @Environment(ShellContext.self) private var shell

  func body(content: Content) -> some View {
    content.nettSheet(item: $router.sheet) { route in
      SheetDestination(route: route)
        .shellEnvironment(shell)
        .undoSnackbarHost(shell.undo)
        .privacyCover(shell.lock)
    }
  }
}
