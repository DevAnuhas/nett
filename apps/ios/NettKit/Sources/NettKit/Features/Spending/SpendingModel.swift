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

/// How much of a cap a group used, for a bar and a line of text (web `spendingSummary`).
public struct SpendingCapUse: Hashable, Sendable {
  public let limit: Money
  /// 0...100, rounded down and clamped.
  public let fill: Int
  public let over: Bool

  /// `Of a Rs 40,000.00 cap` / `Over the Rs 40,000.00 cap`.
  public var text: String { "\(over ? "Over the" : "Of a") \(MoneyFormatter.format(limit)) cap" }

  public init?(spent: Money, cap: Money?) {
    guard let cap, cap.minor > 0 else { return nil }
    limit = cap
    fill = min(100, PlaceMoney.percent(spent.minor, of: cap.minor))
    over = spent.minor > cap.minor
  }
}

/// One row of the report.
public struct SpendingRow: Hashable, Sendable, Identifiable {
  public let key: String
  public let label: String
  public let total: Money
  public let count: Int
  public let cap: SpendingCapUse?

  public var id: String { key }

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
    async let planCall = placesCall { try await api.plan() }
    do throws(APIError) {
      let loaded = try await placesCall { try await api.spending(asked) }
      let plan = try? await planCall
      guard asked == query else { return }
      report = loaded
      projects = plan?.plan.projects ?? projects
      loadError = nil
    } catch {
      guard asked == query else { return }
      loadError = error
    }
  }

  /// `Spent` / `Spent on projects`.
  public var totalTitle: String { groupBy == .project ? "Spent on projects" : "Spent" }

  /// `1–30 Nov` for the report's range.
  public var periodText: String? {
    report.map { PlacesFormat.period(from: $0.from, to: $0.to, today: today) }
  }

  /// Every group with money spent, largest first; day groups read `Monday 30 Nov`.
  public var rows: [SpendingRow] {
    guard let report else { return [] }
    return Self.rows(report, groupBy: groupBy, today: today)
  }

  public static func rows(_ report: SpendingReport, groupBy: SpendingGroupBy, today: LocalDate) -> [SpendingRow] {
    report.groups
      .filter { $0.total.minor > 0 }
      .enumerated()
      .sorted { ($1.element.total.minor, $0.offset) < ($0.element.total.minor, $1.offset) }
      .map(\.element)
      .map { group in
        let label = groupBy == .day && LocalDate(group.key) != nil
          ? PlacesFormat.dayHeading(group.key, today: today) : group.label
        return SpendingRow(
          key: group.key, label: label, total: group.total, count: group.count,
          cap: SpendingCapUse(spent: group.total, cap: group.cap))
      }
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
