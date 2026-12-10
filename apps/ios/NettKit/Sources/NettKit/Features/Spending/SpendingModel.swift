import Foundation
import Observation

/// Which dates the Spending screen covers (web `lib/spending/query.ts`: This cycle, This month,
/// Dates).
public enum SpendingPeriod: Hashable, Sendable {
  /// The current pay cycle (the server's default range).
  case cycle
  /// From the 1st of today's month to today.
  case month
  /// Any two dates, in either order.
  case dates(from: LocalDate, to: LocalDate)

  /// The menu's words.
  public var label: String {
    switch self {
    case .cycle: "This cycle"
    case .month: "This month"
    case .dates: "Dates"
    }
  }

  /// The range sent to the server; nil for the cycle (the server picks it).
  public func range(today: LocalDate) -> (from: LocalDate, to: LocalDate)? {
    switch self {
    case .cycle:
      return nil
    case .month:
      return (LocalDate(year: today.year, month: today.month, day: 1) ?? today, today)
    case .dates(let from, let to):
      return from <= to ? (from, to) : (to, from)
    }
  }
}

extension CycleSummary.Row {
  /// `1 payment`, `3 payments`.
  public var countText: String { PlacesFormat.count(count, "payment", "payments") }
}

/// The Spending screen: a period, a grouping, the total, every group largest first with caps, and
/// projects kept apart (web `/spending`).
@Observable
@MainActor
public final class SpendingModel {
  private let api: any NettAPI
  public let today: LocalDate
  public private(set) var period: SpendingPeriod = .cycle
  public private(set) var groupBy: SpendingGroupBy = .category
  public private(set) var report: SpendingReport?
  /// Projects, shown apart from personal spending; empty when the plan could not be read.
  public private(set) var projects: [PlanView.Project] = []
  public private(set) var isLoading = false
  public private(set) var loadError: APIError?
  /// The query the report on screen answers (nil before the first report).
  private var reportQuery: SpendingQuery?

  public init(api: any NettAPI, today: LocalDate = PlacesFormat.today()) {
    self.api = api
    self.today = today
  }

  /// The query for a period and grouping: project spending is included only when grouping by
  /// project (web `parseSpendingView`).
  public static func query(period: SpendingPeriod, groupBy: SpendingGroupBy, today: LocalDate) -> SpendingQuery {
    let range = period.range(today: today)
    return SpendingQuery(
      from: range?.from.description, to: range?.to.description, groupBy: groupBy,
      includeProjects: groupBy == .project)
  }

  public var query: SpendingQuery { Self.query(period: period, groupBy: groupBy, today: today) }

  /// Shows a period and a grouping (one read for both, as `.task(id:)` asks).
  public func show(period: SpendingPeriod, groupBy: SpendingGroupBy) async {
    self.period = period
    self.groupBy = groupBy
    await load()
  }

  public func select(period: SpendingPeriod) async {
    self.period = period
    await load()
  }

  public func select(groupBy: SpendingGroupBy) async {
    self.groupBy = groupBy
    await load()
  }

  /// Reads the report for the current query. A response for an older query (the person changed
  /// the period meanwhile) is dropped.
  public func load() async {
    let asked = query
    let api = self.api
    isLoading = true
    defer { isLoading = false }
    async let planCall = api.plan()
    do {
      let loaded = try await api.spending(asked)
      let plan = try? await planCall
      guard asked == query else { return }
      report = loaded
      reportQuery = asked
      projects = plan?.plan.projects ?? projects
      loadError = nil
    } catch {
      guard asked == query, let failure = placesFailure(error) else { return }
      loadError = failure
    }
  }

  // MARK: Saying what is on screen

  /// The report on screen answers the period and grouping chosen now.
  public var isCurrent: Bool { report != nil && reportQuery == query }

  /// A new period or grouping is loading over the report for the last one: the figures on screen
  /// are not yet the ones the toolbar names (the screen says it is loading). A pull to refresh of
  /// the same query does not count; it has the system's spinner.
  public var isSwitching: Bool { isLoading && report != nil && !isCurrent }

  /// A failed read while a report is on screen (a refresh, or a change of period or grouping): the
  /// report stays, and the screen says so with Try again. Nil before the first report, whose
  /// failure fills the screen instead.
  public var refreshError: APIError? { report == nil ? nil : loadError }

  /// The inline row for `refreshError` (proposed words): why, and, when the figures are still the
  /// last choice's, that they are.
  public var refreshProblem: String? {
    guard let refreshError else { return nil }
    let stale = isCurrent ? "" : " The figures below are from before the change."
    return "Couldn't refresh. \(refreshError.userMessage)\(stale)"
  }

  /// `Spent` / `Spent on projects`.
  public var totalTitle: String { groupBy == .project ? "Spent on projects" : "Spent" }

  /// `1–30 Nov` for the report's range.
  public var periodText: String? {
    report.map { PlacesFormat.period(from: $0.from, to: $0.to, today: today) }
  }

  /// Every group with money spent, largest first, with its cap; day groups read `Monday 30 Nov`.
  public var rows: [CycleSummary.Row] {
    guard let report else { return [] }
    return Self.rows(report, groupBy: groupBy, today: today)
  }

  /// Home's This-cycle rows (same order, same cap maths and words), every one of them.
  public static func rows(_ report: SpendingReport, groupBy: SpendingGroupBy, today: LocalDate) -> [CycleSummary.Row] {
    CycleSummary.make(report, cycle: nil, today: today, limit: .max).rows.map { row in
      guard groupBy == .day, LocalDate(row.id) != nil else { return row }
      var day = row
      day.label = PlacesFormat.dayHeading(row.id, today: today)
      return day
    }
  }

  /// A cap's use for a bar and its words, from what was spent (Plan's caps; Home's maths).
  public static func capUse(spent: Money, cap: Money?) -> CycleSummary.Row.Cap? {
    CycleSummary.cap(SpendingReport.Group(key: "", label: "", total: spent, count: 0, cap: cap))
  }

  /// Projects are shown apart unless the report is already by project (web).
  public var showsProjectsApart: Bool { groupBy != .project && !projects.isEmpty }

  /// The segmented control's words (`Day` is the app's addition; the web has three).
  public static func label(_ groupBy: SpendingGroupBy) -> String {
    switch groupBy {
    case .category: "Category"
    case .merchant: "Merchant"
    case .project: "Project"
    case .day: "Day"
    }
  }
}
