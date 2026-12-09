import Foundation
import Testing
@testable import NettKit

@Suite("Spending: periods, grouping, caps and the report")
@MainActor
struct SpendingModelTests {
  private let today = LocalDate("2026-12-04")!
  private let lkr = { (minor: Int64) in Money(minor: minor, currency: "LKR") }

  @Test("periods: the cycle is the server's, the month starts on the 1st, dates in either order")
  func periods() {
    #expect(SpendingPeriod.cycle.range(today: today) == nil)
    let month = SpendingPeriod.month.range(today: today)
    #expect(month?.from.description == "2026-12-01" && month?.to.description == "2026-12-04")
    let dates = SpendingPeriod.dates(from: LocalDate("2026-11-30")!, to: LocalDate("2026-11-01")!).range(today: today)
    #expect(dates?.from.description == "2026-11-01" && dates?.to.description == "2026-11-30")
    #expect(SpendingPeriod.cycle.label == "This cycle")
    #expect(SpendingPeriod.month.label == "This month")
  }

  @Test("the query includes projects only when grouped by project (web parseSpendingView)")
  func queries() {
    #expect(SpendingModel.query(period: .cycle, groupBy: .category, today: today) == SpendingQuery(groupBy: .category, includeProjects: false))
    #expect(
      SpendingModel.query(period: .month, groupBy: .project, today: today)
        == SpendingQuery(from: "2026-12-01", to: "2026-12-04", groupBy: .project, includeProjects: true))
    #expect(SpendingModel.query(period: .cycle, groupBy: .day, today: today).includeProjects == false)
  }

  @Test("caps: a bar only with a cap, clamped, over when spent passes it (Home's maths)")
  func caps() {
    #expect(SpendingModel.capUse(spent: lkr(100), cap: nil) == nil)
    #expect(SpendingModel.capUse(spent: lkr(100), cap: lkr(0)) == nil)
    let under = SpendingModel.capUse(spent: lkr(3_000_000), cap: lkr(4_000_000))
    #expect(under?.percent == 75 && under?.over == false && under?.text == "Of a Rs 40,000.00 cap")
    let over = SpendingModel.capUse(spent: lkr(5_000_000), cap: lkr(4_000_000))
    #expect(over?.percent == 100 && over?.over == true && over?.text == "Over the Rs 40,000.00 cap")
    #expect(SpendingModel.capUse(spent: lkr(4_000_000), cap: lkr(4_000_000))?.over == false)
  }

  @Test("rows: largest first, ties in order, nothing spent left out, days in words")
  func rows() {
    let report = SpendingReport(
      from: "2026-12-01", to: "2026-12-04", currency: "LKR", total: lkr(900),
      groups: [
        .init(key: "2026-12-03", label: "2026-12-03", total: lkr(300), count: 2),
        .init(key: "2026-12-04", label: "2026-12-04", total: lkr(500), count: 1, cap: lkr(400), capUsedBps: 12_500),
        .init(key: "2026-12-02", label: "2026-12-02", total: lkr(300), count: 3),
        .init(key: "2026-12-01", label: "2026-12-01", total: lkr(0), count: 1),
        .init(key: "refunds", label: "Refunds", total: lkr(-50), count: 1),
      ])
    let rows = SpendingModel.rows(report, groupBy: .day, today: today)
    #expect(rows.map(\.id) == ["2026-12-04", "2026-12-03", "2026-12-02"])
    #expect(rows.map(\.label) == ["Today", "Yesterday", "Wednesday 2 Dec"])
    #expect(rows[0].cap?.over == true && rows[0].countText == "1 payment" && rows[2].countText == "3 payments")
    #expect(SpendingModel.rows(report, groupBy: .category, today: today).first?.label == "2026-12-04")
  }

  @Test("loading the cycle by category, then by project")
  func load() async throws {
    let api = MockNettAPI()
    let model = SpendingModel(api: api, today: PlacesFormat.sampleToday)
    await model.load()
    #expect(model.loadError == nil)
    let report = try #require(model.report)
    #expect(report.total.minor > 0)
    #expect(model.totalTitle == "Spent")
    #expect(model.periodText != nil)
    #expect(!model.rows.isEmpty)
    #expect(model.rows.map(\.total.minor) == model.rows.map(\.total.minor).sorted(by: >))
    #expect(model.rows.contains { $0.cap != nil }, "groceries, eating out or transport carry caps")
    #expect(model.showsProjectsApart && model.projects.first?.name == "Home office")
    await model.select(groupBy: .project)
    #expect(model.totalTitle == "Spent on projects" && !model.showsProjectsApart)
    #expect(model.report?.groups.allSatisfy { !$0.label.isEmpty } == true)
    await model.select(period: .month)
    #expect(model.report?.from == "2026-12-01")
    await model.show(period: .cycle, groupBy: .merchant)
    #expect(model.period == .cycle && model.groupBy == .merchant && model.totalTitle == "Spent")
    #expect(model.query == SpendingQuery(groupBy: .merchant, includeProjects: false))
  }

  @Test("a load replaced by a newer one, or cancelled, shows no error")
  func cancelledLoad() async {
    let model = SpendingModel(api: MockNettAPI(latency: .seconds(30)), today: PlacesFormat.sampleToday)
    let task = Task { await model.load() }
    task.cancel()
    await task.value
    #expect(model.loadError == nil && model.report == nil && !model.isLoading)
  }

  @Test("a failed load reports the error")
  func failedLoad() async {
    let api = MockNettAPI()
    let model = SpendingModel(api: api, today: PlacesFormat.sampleToday)
    // `load` asks for the plan and the report at once, and either may reach the mock first: one
    // failure each, so the report fails whatever the order (the plan's is ignored, as in the app).
    await api.failNext(with: .rateLimited(retryAfter: 30))
    await api.failNext(with: .rateLimited(retryAfter: 30))
    await model.load()
    #expect(model.loadError == .rateLimited(retryAfter: 30))
    #expect(model.report == nil && model.rows.isEmpty)
  }

  @Test("a new period loading over the last one's report says so, until its own report lands")
  func switching() async throws {
    let api = GatedAPI()
    let model = SpendingModel(api: api, today: PlacesFormat.sampleToday)
    await model.load()
    #expect(model.isCurrent && !model.isSwitching && model.refreshError == nil)
    await api.hold(.plan)
    let change = Task { await model.show(period: .month, groupBy: .category) }
    await api.arrived(.plan)
    #expect(model.isSwitching && !model.isCurrent, "the cycle's figures under This month")
    await api.release(.plan)
    await change.value
    #expect(!model.isSwitching && model.isCurrent && model.report?.from == "2026-12-01")

    await api.hold(.plan)
    let refresh = Task { await model.load() }
    await api.arrived(.plan)
    #expect(model.isLoading && !model.isSwitching, "a refresh of the same query has the system's spinner")
    await api.release(.plan)
    await refresh.value
  }

  @Test("a failed change keeps the last report and says so inline; Try again recovers")
  func failedChange() async throws {
    let api = MockNettAPI()
    let model = SpendingModel(api: api, today: PlacesFormat.sampleToday)
    await model.load()
    let before = try #require(model.report)
    await api.failNext(with: .offline)
    await api.failNext(with: .offline)
    await model.show(period: .month, groupBy: .category)
    #expect(model.report == before && !model.isCurrent)
    #expect(model.refreshError == .offline)
    #expect(model.refreshProblem == "Couldn't refresh. \(APIError.offline.userMessage) The figures below are from before the change.")
    await model.load()
    #expect(model.refreshError == nil && model.refreshProblem == nil && model.isCurrent)

    await api.failNext(with: .offline)
    await api.failNext(with: .offline)
    await model.load()
    #expect(model.refreshProblem == "Couldn't refresh. \(APIError.offline.userMessage)", "same query: the figures are current")
  }

  @Test("before any report, a failure is the screen's, not an inline row")
  func firstFailureIsNotInline() async {
    let api = MockNettAPI()
    let model = SpendingModel(api: api, today: PlacesFormat.sampleToday)
    await api.failNext(with: .offline)
    await api.failNext(with: .offline)
    await model.load()
    #expect(model.loadError == .offline && model.refreshError == nil && model.refreshProblem == nil)
    #expect(!model.isCurrent && !model.isSwitching)
  }

  @Test("the grouping control's words")
  func labels() {
    #expect(SpendingGroupBy.allCases.map(SpendingModel.label) == ["Category", "Merchant", "Project", "Day"])
  }
}
