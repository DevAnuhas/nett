import Foundation
import Observation

/// Everything Home draws, worked out from one read (pure: `HomeContent(home:holdings:now:)`).
public struct HomeContent: Equatable, Sendable {
  public enum Hero: Equatable, Sendable {
    /// No cycle and no known balance: a calm explanation and "Add an account" instead of Rs 0.00.
    case noBasis
    /// The figure (exact), what went over today, and two facts in whole rupees (D-039).
    case figure(today: Money, overBy: Money?, subline: HeroText.Subline, provisional: Bool)
  }

  public var home: HomeView
  public var today: LocalDate
  public var greeting: String
  public var hero: Hero
  public var accountGroups: [HomeAccountGroup]
  /// Nil when there is no cycle yet (the server sends no cycle spending).
  public var cycle: CycleSummary?
  /// False when the investments' values could not be read: their rows show the ledger figure.
  public var investmentsValued: Bool

  /// - Parameter holdings: the investments' current values (D-038); nil when they could not be read.
  public init(home: HomeView, holdings: [HoldingView]?, now: Date) {
    let timeZone = TimeZone(identifier: home.profile.timeZone) ?? .current
    let today = LocalDate(containing: now, in: timeZone)
    let safe = home.safeToSpend
    self.home = home
    self.today = today
    greeting = GreetingText.greeting(now: now, timeZone: timeZone, displayName: home.profile.displayName)
    hero =
      HeroText.hasBasis(safe, accounts: home.accounts)
      ? .figure(
        today: safe.today, overBy: safe.overBy, subline: HeroText.subline(safe, today: today),
        provisional: safe.provisional)
      : .noBasis
    accountGroups = HomeAccounts.groups(
      home.accounts, investments: InvestmentSummary.byPlace(holdings ?? []), today: today)
    cycle = home.cycleSpending.map { CycleSummary.make($0, cycle: safe.cycle, today: today) }
    investmentsValued = holdings != nil
  }

  /// No places at all: Home invites the first statement import.
  public var hasNoAccounts: Bool { accountGroups.isEmpty }
}

/// Home's view model: one read of `GET /v1/home` (plus the investments' values for D-038), kept
/// on screen through refreshes, and the widget snapshot written after every successful read.
@MainActor
@Observable
public final class HomeModel {
  public enum Phase: Equatable, Sendable {
    /// First read in flight: placeholders over sample rows.
    case loading
    case loaded
    /// The first read failed: an error with a retry button.
    case failed(APIError)
  }

  /// The questions Home's card shows come from the shared `QuestionsModel`; this is only the count
  /// written to the widget snapshot, so it asks for the most the endpoint gives.
  public static let queueLimit = 20

  public private(set) var phase: Phase = .loading
  /// The last good content; kept while a refresh runs or after a refresh fails.
  public private(set) var content: HomeContent?
  /// A refresh failed while older content is on screen.
  public private(set) var refreshError: APIError?
  public private(set) var isRefreshing = false

  private let api: any NettAPI
  private let snapshots: WidgetSnapshotWriter?
  private let now: @Sendable () -> Date

  public init(api: any NettAPI, snapshots: WidgetSnapshotWriter? = nil, now: @escaping @Sendable () -> Date = { .now }) {
    self.api = api
    self.snapshots = snapshots
    self.now = now
  }

  /// Reads Home (the first time, after a failure, and on pull to refresh). Content on screen stays
  /// until the new read arrives; a failed refresh keeps it and sets `refreshError`.
  public func load() async {
    guard !isRefreshing else { return }
    isRefreshing = true
    defer { isRefreshing = false }
    if content == nil { phase = .loading }
    do {
      let home = try await api.home(queueLimit: Self.queueLimit)
      let at = now()
      content = HomeContent(home: home, holdings: await holdings(for: home), now: at)
      phase = .loaded
      refreshError = nil
      // The widget keeps its last figure if this write fails; the next load writes again.
      try? snapshots?.save(WidgetSnapshot(home: home, openQuestions: home.queue.openCount, updatedAt: at))
    } catch {
      let apiError = (error as? APIError) ?? .server(String(describing: error))
      if content == nil {
        phase = .failed(apiError)
      } else {
        refreshError = apiError
      }
    }
  }

  /// The investments' values (D-038), read only when Home has an investment place. Nil when they
  /// could not be read: the rows then show the ledger figure, as the web falls back.
  private func holdings(for home: HomeView) async -> [HoldingView]? {
    guard home.accounts.contains(where: { $0.kind == .investment && !$0.archived }) else { return [] }
    return try? await api.plan().holdings
  }

  public func dismissRefreshError() { refreshError = nil }
}
