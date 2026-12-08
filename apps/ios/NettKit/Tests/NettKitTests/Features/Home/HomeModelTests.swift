import Foundation
import Testing
@testable import NettKit

@Suite("Home: the view model")
@MainActor
struct HomeModelTests {
  private let now = SampleData.now

  @Test("a read fills Home: hero, groups with investment values, this cycle, greeting")
  func loads() async throws {
    let api = GatedAPI()
    let model = HomeModel(api: api, now: { SampleData.now })
    #expect(model.phase == .loading && model.content == nil)
    await model.load()
    #expect(model.phase == .loaded)
    let content = try #require(model.content)
    #expect(content.today == SampleData.today)
    #expect(content.greeting.text.hasSuffix(", Dilani"))
    guard case .figure(let today, _, let subline, let provisional) = content.hero else {
      Issue.record("expected a figure, got \(content.hero)")
      return
    }
    let home = try await api.mock.home(queueLimit: nil)
    #expect(today == home.safeToSpend.today && !provisional)
    #expect(subline.facts.contains(" left · "))
    #expect(content.accountGroups.map(\.key) == [.everyday, .savings])
    // Archived places never show.
    #expect(!content.accountGroups.flatMap(\.rows).contains { $0.id == SampleData.Ids.oldSavings })
    // D-038: the fund shows its holdings' value (from the same read), not the ledger figure.
    let fundValue = home.holdings.filter { $0.accountId == SampleData.Ids.moneyMarket }.map(\.value)
    #expect(!fundValue.isEmpty)
    let fundRow = try #require(content.accountGroups[1].rows.first { $0.id == SampleData.Ids.moneyMarket })
    #expect(fundRow.figure == .balance(HomeAccounts.sumByCurrency(fundValue), estimated: false))
    #expect(content.cycle != nil)
    #expect(await api.calls == [.home], "one read: no Plan read for the investments")
  }

  @Test("a place with no holding shows its ledger figure")
  func noHoldingLedgerFigure() async throws {
    var home = try await MockNettAPI().home(queueLimit: nil)
    home.holdings = []
    let content = HomeContent(home: home, now: now)
    let fund = try #require(content.accountGroups[1].rows.first { $0.id == SampleData.Ids.moneyMarket })
    let ledger = try #require(home.accounts.first { $0.id == SampleData.Ids.moneyMarket })
    #expect(fund.figure == .balance(ledger.balances, estimated: false))
  }

  @Test("a failed first read shows the error; a retry recovers")
  func firstReadFails() async {
    let api = GatedAPI()
    await api.fail(.home, with: .offline)
    let model = HomeModel(api: api, now: { SampleData.now })
    await model.load()
    #expect(model.phase == .failed(.offline) && model.content == nil)
    await model.load()
    #expect(model.phase == .loaded && model.content != nil && model.refreshError == nil)
  }

  @Test("Home with the app's server not deployed: can't be reached, never a missing record; retry recovers")
  func serverNotDeployed() async {
    let api = GatedAPI()
    await api.fail(.home, with: .serviceUnavailable)
    let model = HomeModel(api: api, now: { SampleData.now })
    await model.load()
    #expect(model.phase == .failed(.serviceUnavailable) && model.content == nil)
    let message = APIError.serviceUnavailable.userMessage
    #expect(message == "Nett's server can't be reached right now. Your data is safe; try again in a little while.")
    #expect(!message.contains("isn't there") && APIError.serviceUnavailable.isRetryable)
    await model.load()
    #expect(model.phase == .loaded && model.content != nil)
  }

  @Test("a failed refresh keeps what is on screen and says so")
  func refreshFails() async throws {
    let api = GatedAPI()
    let model = HomeModel(api: api, now: { SampleData.now })
    await model.load()
    let before = try #require(model.content)
    await api.fail(.home, with: .rateLimited(retryAfter: 30))
    await model.load()
    #expect(model.phase == .loaded && model.content == before)
    #expect(model.refreshError == .rateLimited(retryAfter: 30))
    model.dismissRefreshError()
    #expect(model.refreshError == nil)
  }

  @Test("one read at a time: a refresh while loading does nothing")
  func oneAtATime() async {
    let api = GatedAPI()
    await api.hold(.home)
    let model = HomeModel(api: api, now: { SampleData.now })
    let first = Task { await model.load() }
    await api.arrived(.home)
    #expect(model.isRefreshing)
    await model.load()
    await api.release(.home)
    await first.value
    #expect(await api.calls.filter { $0 == .home }.count == 1)
    #expect(!model.isRefreshing)
  }

  @Test("every good read writes the widget snapshot and reloads the widgets; a failed one does not")
  func writesSnapshot() async throws {
    let directory = Today.temporaryDirectory()
    defer { try? FileManager.default.removeItem(at: directory) }
    let reloads = CallCounter()
    let writer = WidgetSnapshotWriter(directory: directory, reload: { reloads.increment() })
    let api = GatedAPI()
    let model = HomeModel(api: api, snapshots: writer, now: { SampleData.now })
    await model.load()
    let snapshot = try #require(writer.read())
    let home = try await api.mock.home(queueLimit: HomeModel.queueLimit)
    #expect(snapshot == WidgetSnapshot(home: home, openQuestions: home.queue.openCount, updatedAt: SampleData.now))
    #expect(snapshot.safeToday == home.safeToSpend.today && snapshot.openQuestions > 0)
    #expect(snapshot.cashLastCountedOn == SampleData.date(daysAgo: 9))
    #expect(reloads.value == 1)
    await api.fail(.home, with: .offline)
    await model.load()
    #expect(reloads.value == 1)
  }

  @Test("an older Home reply cannot restore the widget during or after sign-out", arguments: [false, true])
  func oldWidgetReply(_ replacement: Bool) async throws {
    let directory = Today.temporaryDirectory()
    defer { try? FileManager.default.removeItem(at: directory) }
    let writer = WidgetSnapshotWriter(directory: directory, reload: {})
    let clock = TestClock()
    let (_, sessions, _, _) = Shell.auth([], clock: clock)
    let api = GatedAPI()
    await api.hold(.home)
    let model = HomeModel(api: api, snapshots: writer, sessions: sessions, now: { SampleData.now })
    let read = Task { await model.load() }
    await api.arrived(.home)
    _ = await sessions.beginSignOut(userId: Shell.userId) { $0 }
    if replacement { try await sessions.signIn(Shell.session(userId: Shell.otherUser, clock: clock)) }
    await api.release(.home)
    await read.value

    #expect(writer.read() == nil)
  }
}

@Suite("Home: content from one read")
struct HomeContentTests {
  private let now = Date(timeIntervalSince1970: 1_796_342_400 + 6 * 3_600)  // 2026-12-04 11:30 Colombo

  @Test("no cycle and no known balance: no figure, a calm explanation instead")
  func noBasis() {
    let home = Today.home(safe: Today.safe(today: 0, cycle: nil, spendable: 0), accounts: [Today.bank(verifiedAsOf: nil, known: false)])
    let content = HomeContent(home: home, now: now)
    #expect(content.hero == .noBasis)
    #expect(content.today == Today.day("2026-12-04"))
  }

  @Test("no cycle but a known balance: the provisional figure and its explanation")
  func provisional() {
    let safe = Today.safe(today: 61_333, cycle: nil, spendable: 1_840_000)
    let content = HomeContent(home: Today.home(safe: safe, accounts: [Today.bank()]), now: now)
    guard case .figure(let today, let overBy, let subline, let provisional) = content.hero else {
      Issue.record("expected a figure")
      return
    }
    #expect(today == Today.lkr(61_333) && overBy == nil && provisional)
    #expect(subline.facts == "Rs 18,400 to spend · no payday yet")
    #expect(content.cycle == nil)
  }

  @Test("over budget carries the amount over")
  func over() {
    let safe = Today.safe(today: 0, overBy: Today.lkr(120_000))
    let content = HomeContent(home: Today.home(safe: safe, accounts: []), now: now)
    guard case .figure(_, let overBy, _, _) = content.hero else {
      Issue.record("expected a figure")
      return
    }
    #expect(overBy == Today.lkr(120_000))
    #expect(content.hasNoAccounts)
  }

  @Test("an unknown time zone falls back to the phone's, never a crash")
  func badTimeZone() {
    var home = Today.home(accounts: [])
    home.profile.timeZone = "Mars/Olympus"
    let content = HomeContent(home: home, now: now)
    #expect(content.today == LocalDate(containing: now, in: .current))
  }
}
