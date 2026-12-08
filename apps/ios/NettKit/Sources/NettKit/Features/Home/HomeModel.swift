import Foundation
import Observation

/// Everything Home draws, worked out from one read (pure: `HomeContent(home:now:)`).
public struct HomeContent: Equatable, Sendable {
  public enum Hero: Equatable, Sendable {
    /// No cycle and no known balance: a calm explanation and "Add an account" instead of Rs 0.00.
    case noBasis
    /// The figure (exact), what went over today, and two facts in whole rupees (D-039).
    case figure(today: Money, overBy: Money?, subline: HeroText.Subline, provisional: Bool)
  }

  public var home: HomeView
  public var today: LocalDate
  public var greeting: GreetingText.Greeting
  public var hero: Hero
  public var accountGroups: [HomeAccountGroup]
  /// Nil when there is no cycle yet (the server sends no cycle spending).
  public var cycle: CycleSummary?

  /// Investment places show their holdings' value from the same read (`home.holdings`, D-038).
  public init(home: HomeView, now: Date) {
    let timeZone = TimeZone(identifier: home.profile.timeZone) ?? .current
    let today = LocalDate(containing: now, in: timeZone)
    let safe = home.safeToSpend
    self.home = home
    self.today = today
    greeting = GreetingText.parts(now: now, timeZone: timeZone, displayName: home.profile.displayName)
    hero =
      HeroText.hasBasis(safe, accounts: home.accounts)
      ? .figure(
        today: safe.today, overBy: safe.overBy, subline: HeroText.subline(safe, today: today),
        provisional: safe.provisional)
      : .noBasis
    accountGroups = HomeAccounts.groups(
      home.accounts, investments: InvestmentSummary.byPlace(home.holdings), today: today)
    cycle = home.cycleSpending.map { CycleSummary.make($0, cycle: safe.cycle, today: today) }
  }

  /// No places at all: Home invites the first statement import.
  public var hasNoAccounts: Bool { accountGroups.isEmpty }
}

/// Home's view model: one read of `GET /v1/home` (investments' values included, D-038), kept on
/// screen through refreshes, and the widget snapshot written after every successful read.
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
  private let sessions: SessionManager?
  private let now: @Sendable () -> Date

  public init(
    api: any NettAPI, snapshots: WidgetSnapshotWriter? = nil, sessions: SessionManager? = nil,
    now: @escaping @Sendable () -> Date = { .now }
  ) {
    self.api = api
    self.snapshots = snapshots
    self.sessions = sessions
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
      let session = await sessions?.identity ?? SessionIdentity.required
      let home = try await SessionIdentity.$required.withValue(session) { try await api.home(queueLimit: Self.queueLimit) }
      let at = now()
      content = HomeContent(home: home, now: at)
      phase = .loaded
      refreshError = nil
      // The widget keeps its last figure if this write fails; the next load writes again.
      if let snapshots {
        let snapshot = WidgetSnapshot(home: home, openQuestions: home.queue.openCount, updatedAt: at)
        if let sessions {
          if let session { await sessions.publishIfCurrent(session) { try? snapshots.save(snapshot) } }
        } else {
          try? snapshots.save(snapshot)
        }
      }
    } catch {
      let apiError = (error as? APIError) ?? .server(String(describing: error))
      if content == nil {
        phase = .failed(apiError)
      } else {
        refreshError = apiError
      }
    }
  }

  public func dismissRefreshError() { refreshError = nil }
}
