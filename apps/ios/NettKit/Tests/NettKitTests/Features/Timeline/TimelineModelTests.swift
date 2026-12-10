import Foundation
import Testing
@testable import NettKit

@MainActor
@Suite("Timeline: the view model")
struct TimelineModelTests {
  /// Search waits for nothing in tests, but a superseded search still sees its cancellation.
  private func model(_ api: MockNettAPI) -> TimelineModel {
    TimelineModel(api: api, now: { SampleData.now }, debounce: .zero, sleep: { _ in try Task.checkCancellation() })
  }

  private func rows(_ model: TimelineModel) -> [TimelineModel.Row] { model.sections.flatMap(\.rows) }

  @Test("nothing loads until the screen asks")
  func nothingOnInit() async {
    let api = MockNettAPI()
    let model = model(api)
    #expect(model.phase == .idle)
    #expect(await api.calls.isEmpty)
  }

  @Test("the first load groups rows by purchase day in the owner's time zone, newest first")
  func firstLoad() async throws {
    let api = MockNettAPI()
    let model = model(api)
    await model.load()
    #expect(model.phase == .loaded)
    #expect(model.timeZone.identifier == "Asia/Colombo")
    #expect(model.today == LocalDate("2026-12-03"))
    #expect(model.sections.first?.heading == "Today")
    #expect(model.sections.dropFirst().first?.heading == "Yesterday")
    #expect(model.sections.map(\.id) == model.sections.map(\.id).sorted(by: >))
    #expect(Set(model.sections.map(\.id)).count == model.sections.count)
    #expect(rows(model).count == TimelineModel.pageSize)
    #expect(model.hasMore)
    #expect(Set(await api.calls) == ["me", "accounts", "transactions"])
    // Filter options: money places only, and the categories.
    #expect(model.accountOptions.contains { $0.id == SampleData.Ids.cash })
    #expect(!model.accountOptions.contains { $0.id == SampleData.Ids.unassigned })
    #expect(model.categoryOptions.contains { $0.id == SampleData.Ids.groceries })
  }

  @Test("a second load is a no-op once loaded")
  func loadOnce() async {
    let api = MockNettAPI()
    let model = model(api)
    await model.load()
    await model.load()
    #expect(await api.calls.filter { $0 == "transactions" }.count == 1)
  }

  @Test("rows carry the plain title and a subtitle that says each thing once")
  func rowWords() async throws {
    let model = model(MockNettAPI())
    await model.load()
    let bakery = try #require(rows(model).first { $0.item.merchant == "SAMPLE BAKERY" })
    #expect(bakery.title == "SAMPLE BAKERY")
    #expect(bakery.subtitle == "Eating out, ComBank debit")
  }

  @Test("paging appends the next page by cursor until there is none")
  func paging() async throws {
    let api = MockNettAPI()
    let model = model(api)
    await model.load()
    let firstIds = rows(model).map(\.id)
    while model.hasMore { await model.loadMore() }
    let all = rows(model).map(\.id)
    #expect(Array(all.prefix(firstIds.count)) == firstIds)
    #expect(all.count == SampleData.transactionDetails.count)
    #expect(Set(all).count == all.count)
    let calls = await api.calls.count
    await model.loadMore()
    #expect(await api.calls.count == calls)
  }

  @Test("a state filter reloads at once with only those rows")
  func stateFilter() async throws {
    let model = model(MockNettAPI())
    await model.load()
    model.filters.state = .estimated
    await model.pendingReload?.value
    #expect(!rows(model).isEmpty)
    #expect(rows(model).allSatisfy { $0.item.state == .estimated })
    #expect(model.isFiltered)
  }

  @Test("a kind filter narrows to that kind")
  func kindFilter() async throws {
    let model = model(MockNettAPI())
    await model.load()
    model.filters.kind = .transfer
    await model.pendingReload?.value
    #expect(!rows(model).isEmpty && rows(model).allSatisfy { $0.item.kind == .transfer })
  }

  @Test("on one place's rows the place's own name leaves the subtitle")
  func accountScope() async throws {
    let model = model(MockNettAPI())
    await model.load()
    model.filters.accountId = SampleData.Ids.cash
    await model.pendingReload?.value
    let cashRows = rows(model)
    #expect(!cashRows.isEmpty)
    #expect(cashRows.allSatisfy { !($0.subtitle ?? "").hasSuffix("Cash") })
  }

  @Test("search waits for the last keystroke and sends only that")
  func debouncedSearch() async throws {
    let api = MockNettAPI()
    let model = model(api)
    await model.load()
    model.searchText = "s"
    model.searchText = "sa"
    model.searchText = "  sample bakery "
    await model.pendingReload?.value
    #expect(await api.calls.filter { $0 == "transactions" }.count == 2)
    #expect(!rows(model).isEmpty)
    #expect(rows(model).allSatisfy { ($0.item.merchant ?? $0.item.description).localizedCaseInsensitiveContains("sample bakery") })
    #expect(model.isFiltered)
  }

  @Test("a filter change while a search waits sends the search as typed")
  func filterDuringSearch() async throws {
    let api = MockNettAPI()
    let model = model(api)
    await model.load()
    model.searchText = "sample taxi"
    model.filters.state = .confirmed
    await model.pendingReload?.value
    #expect(model.query(cursor: nil).search == "sample taxi")
    #expect(!rows(model).isEmpty && rows(model).allSatisfy { $0.item.description == "SAMPLE TAXI" })
  }

  @Test("the same search again does not reload")
  func sameSearch() async throws {
    let api = MockNettAPI()
    let model = model(api)
    await model.load()
    model.searchText = "bus"
    await model.pendingReload?.value
    model.searchText = "bus "
    await model.pendingReload?.value
    #expect(await api.calls.filter { $0 == "transactions" }.count == 2)
  }

  @Test("searches are trimmed, capped at 100 characters, and blank means none")
  func normalisedSearch() {
    #expect(TimelineModel.normalisedSearch("   ") == nil)
    #expect(TimelineModel.normalisedSearch(" cafe \n") == "cafe")
    #expect(TimelineModel.normalisedSearch(String(repeating: "a", count: 150))?.count == 100)
  }

  @Test("the query carries filters, search, page size and cursor")
  func query() async {
    let model = model(MockNettAPI())
    model.filters = .init(accountId: "a", categoryId: "c", state: .void, kind: .fee)
    await model.pendingReload?.value
    let query = model.query(cursor: "offset:50")
    #expect(query.accountId == "a" && query.categoryId == "c")
    #expect(query.state == [.void] && query.kind == [.fee])
    #expect(query.limit == 50 && query.cursor == "offset:50")
  }

  @Test("clearing filters brings every row back")
  func clear() async throws {
    let model = model(MockNettAPI())
    await model.load()
    model.filters.state = .void
    model.searchText = "nothing matches this"
    await model.pendingReload?.value
    #expect(model.isEmpty && model.isFiltered)
    model.clearFilters()
    await model.pendingReload?.value
    #expect(!model.isFiltered)
    #expect(rows(model).count == TimelineModel.pageSize)
  }

  @Test("a filter reload cancelled before it runs never stands in for the search that replaced it")
  func cancelledReloadBeforeItRuns() async throws {
    let api = ScriptedAPI()
    await api.cancelLikeURLSession()
    let model = TimelineModel(api: api, now: { SampleData.now }, debounce: .zero, sleep: { _ in try Task.checkCancellation() })
    await model.load()
    model.filters.state = .estimated  // reload, replaced at once by the search below
    model.searchText = "sample bakery"
    await model.pendingReload?.value
    #expect(model.query(cursor: nil).state == [.estimated] && model.query(cursor: nil).search == "sample bakery")
    #expect(!rows(model).isEmpty)
    #expect(rows(model).allSatisfy { $0.item.state == .estimated && $0.item.merchant == "SAMPLE BAKERY" })
  }

  @Test("a reload cancelled in flight leaves the rows to the next one, even when the search is as it sent it")
  func cancelledReloadInFlight() async throws {
    let api = ScriptedAPI()
    await api.cancelLikeURLSession()
    let model = TimelineModel(api: api, now: { SampleData.now }, debounce: .zero, sleep: { _ in try Task.checkCancellation() })
    await model.load()
    await api.holdNextTransactions()
    model.filters.state = .estimated
    await api.held()  // the filter's request is on its way
    model.searchText = "x"  // cancels it; the search waits ...
    model.searchText = ""  // ... and is typed away again: back to what the cancelled request sent
    await api.releaseHeld()  // the cancelled request ends as URLSession's does
    await model.pendingReload?.value
    #expect(model.phase == .loaded && model.isFiltered)
    #expect(!rows(model).isEmpty && rows(model).allSatisfy { $0.item.state == .estimated })
  }

  // MARK: Dates

  @Test("a date range reloads once with only purchase days in it, and shows as a chip")
  func dateRange() async throws {
    let api = MockNettAPI()
    let model = model(api)
    await model.load()
    let from = try #require(LocalDate("2026-11-20"))
    let to = try #require(LocalDate("2026-11-30"))
    let before = await api.calls.filter { $0 == "transactions" }.count
    model.setDates(from: from, to: to)
    await model.pendingReload?.value
    #expect(await api.calls.filter { $0 == "transactions" }.count == before + 1)
    #expect(model.query(cursor: nil).from == "2026-11-20" && model.query(cursor: nil).to == "2026-11-30")
    #expect(!rows(model).isEmpty)
    #expect(rows(model).allSatisfy { $0.item.purchaseDate >= "2026-11-20" && $0.item.purchaseDate <= "2026-11-30" })
    #expect(model.isFiltered)
    let chip = try #require(model.chips.last)
    #expect(chip.field == .dates && chip.label == "20–30 Nov")
    #expect(chip.accessibilityLabel == "Filtered by dates 20 to 30 Nov")
  }

  @Test("dates given the wrong way round are swapped; an open end narrows one side")
  func dateRangeEnds() async throws {
    let model = model(MockNettAPI())
    let early = try #require(LocalDate("2026-11-01"))
    let late = try #require(LocalDate("2026-11-30"))
    model.setDates(from: late, to: early)
    #expect(model.filters.from == early && model.filters.to == late)
    model.setDates(from: nil, to: late)
    await model.pendingReload?.value
    #expect(model.query(cursor: nil).from == nil && model.query(cursor: nil).to == "2026-11-30")
    #expect(model.chips.map(\.label) == ["Until 30 Nov"])
  }

  @Test("the dates chip clears both ends; Clear filters clears the dates too")
  func clearDates() async throws {
    let model = model(MockNettAPI())
    await model.load()
    let all = rows(model).count
    let first = try #require(LocalDate("2026-12-01"))
    let third = try #require(LocalDate("2026-12-03"))
    model.setDates(from: first, to: third)
    model.filters.state = .estimated
    await model.pendingReload?.value
    model.clear(.dates)
    await model.pendingReload?.value
    #expect(model.filters == .init(state: .estimated) && model.chips.map(\.field) == [.state])
    model.setDates(from: first, to: nil)
    model.clearFilters()
    await model.pendingReload?.value
    #expect(model.filters == .init() && !model.isFiltered && rows(model).count == all)
  }

  @Test("a failed first load says why, and loading again recovers")
  func firstLoadFails() async throws {
    let api = MockNettAPI()
    for _ in 0..<3 { await api.failNext(with: .offline) }
    let model = model(api)
    await model.load()
    #expect(model.phase == .failed(APIError.offline.userMessage))
    await model.load()
    #expect(model.phase == .loaded && !model.sections.isEmpty)
  }

  @Test("a failed refresh keeps the rows and says so apart")
  func refreshFails() async throws {
    let api = MockNettAPI()
    let model = model(api)
    await model.load()
    let before = model.sections
    await api.failNext(with: .offline)
    await model.refresh()
    #expect(model.phase == .loaded && model.sections == before)
    #expect(model.refreshError == APIError.offline.userMessage)
    await model.refresh()
    #expect(model.refreshError == nil)
  }

  @Test("a failed page keeps the rows, and trying again appends it")
  func loadMoreFails() async throws {
    let api = MockNettAPI()
    let model = model(api)
    await model.load()
    await api.failNext(with: .rateLimited(retryAfter: 30))
    await model.loadMore()
    #expect(model.loadMoreError == "Too many requests at once. Try again in 30 seconds.")
    #expect(rows(model).count == TimelineModel.pageSize && model.hasMore)
    await model.loadMore()
    #expect(model.loadMoreError == nil && rows(model).count > TimelineModel.pageSize)
  }

  @Test("refresh shows writes made elsewhere")
  func refreshSeesWrites() async throws {
    let api = MockNettAPI()
    let model = model(api)
    await model.load()
    let added = try await api.addTransaction(
      AddTransactionInput(amount: TimelineFixture.lkr(42_000), direction: .out, description: "Sample lunch"))
    await model.refresh()
    #expect(rows(model).first?.id == added.id)
  }

  @Test("a day that comes back later in the list joins its own section")
  func sectionsNeverRepeat() throws {
    let today = try #require(LocalDate("2026-12-03"))
    let items = [
      TimelineFixture.item(id: "1", date: "2026-12-03"), TimelineFixture.item(id: "2", date: "2026-12-02"),
      TimelineFixture.item(id: "3", date: "2026-12-03"), TimelineFixture.item(id: "4", date: "bad"),
    ]
    let sections = TimelineModel.sections(items, today: today, ownPlaces: nil, scopedTo: nil)
    #expect(sections.map(\.id) == ["2026-12-03", "2026-12-02", "bad"])
    #expect(sections.map(\.heading) == ["Today", "Yesterday", "bad"])
    #expect(sections[0].rows.map(\.id) == ["1", "3"])
  }

  // MARK: Opened for a place

  @Test("opened for an account, person or category: only its rows, with a chip naming it")
  func scoped() async throws {
    let api = MockNettAPI()
    for scope in [
      TimelineScope(.account, id: SampleData.Ids.cash, name: "Cash"),
      TimelineScope(.person, id: SampleData.Ids.ama, name: "Ama"),
      TimelineScope(.category, id: SampleData.Ids.groceries, name: "Groceries"),
    ] {
      let model = TimelineModel(api: api, scope: scope, now: { SampleData.now }, debounce: .zero, sleep: { _ in })
      #expect(model.filters == scope.filters)
      #expect(model.chips.map(\.label) == [
        scope.kind == .account ? "Account: Cash" : scope.kind == .person ? "Person: Ama" : "Category: Groceries",
      ])
      await model.load()
      let ids = Set(rows(model).map(\.id))
      #expect(!ids.isEmpty, "\(scope.kind) has rows in the sample")
      let expected = try await api.transactions(TransactionFilter(
        accountId: scope.kind == .account ? scope.id : nil, categoryId: scope.kind == .category ? scope.id : nil,
        personId: scope.kind == .person ? scope.id : nil, limit: TimelineModel.pageSize))
      #expect(ids == Set(expected.items.map(\.id)))
    }
  }

  @Test("opened for a place, nothing is read before load(), and load() reads the first page once")
  func scopedReadsOnlyOnLoad() async throws {
    let api = MockNettAPI()
    let model = TimelineModel(
      api: api, scope: TimelineScope(.account, id: SampleData.Ids.cash, name: "Cash"), now: { SampleData.now },
      debounce: .zero, sleep: { _ in })
    // Setting the scope's filters in init must not start a read of its own: one would race load()'s
    // and, landing second, drop load()'s page as stale, so load() returned with no rows.
    #expect(model.pendingReload == nil)
    await model.load()
    #expect(await api.calls.filter { $0 == "transactions" }.count == 1)
    #expect(!rows(model).isEmpty)
  }

  @Test("a filter changed while the first page is loading reloads with it, and the first page is dropped")
  func filterDuringFirstLoad() async throws {
    let api = ScriptedAPI()
    await api.holdNextTransactions()
    let model = TimelineModel(api: api, now: { SampleData.now }, debounce: .zero, sleep: { _ in })
    let first = Task { await model.load() }
    await api.held()
    #expect(model.phase == .loading)
    model.filters.state = .estimated
    #expect(model.pendingReload != nil, "loading has begun: a change reloads")
    await model.pendingReload?.value
    await api.releaseHeld()
    await first.value
    let estimated = try await api.base.transactions(TransactionFilter(state: [.estimated], limit: TimelineModel.pageSize))
    #expect(!estimated.items.isEmpty)
    #expect(Set(rows(model).map(\.id)) == Set(estimated.items.map(\.id)))
    #expect(model.phase == .loaded)
  }

  @Test("clearing the chip shows every row again; other filters make their own chips")
  func clearChip() async throws {
    let api = MockNettAPI()
    let model = TimelineModel(
      api: api, scope: TimelineScope(.person, id: SampleData.Ids.ama, name: "Ama"), now: { SampleData.now },
      debounce: .zero, sleep: { _ in })
    await model.load()
    let scopedCount = rows(model).count
    model.clear(.person)
    await model.pendingReload?.value
    #expect(model.chips.isEmpty && !model.isFiltered)
    #expect(rows(model).count > scopedCount)
    model.filters.state = .estimated
    model.filters.categoryId = SampleData.Ids.groceries
    #expect(model.chips.map(\.field) == [.category, .state])
    #expect(model.chips.first?.label == "Category: Groceries", "named from the filter options")
    #expect(model.chips.first?.accessibilityLabel == "Filtered by Category: Groceries")
  }

  // MARK: Saying what is shown

  @Test("a filter or search change says it is loading until its page lands; a pull to refresh does not")
  func reloadingSign() async throws {
    let api = ScriptedAPI()
    let model = TimelineModel(api: api, now: { SampleData.now }, debounce: .zero, sleep: { _ in })
    await model.load()
    #expect(!model.isReloading, "the first load has its own overlay")

    await api.holdNextTransactions()
    model.filters.state = .estimated
    await api.held()
    #expect(model.isReloading, "the rows on screen still answer the last query")
    await api.releaseHeld()
    await model.pendingReload?.value
    #expect(!model.isReloading && rows(model).allSatisfy { $0.item.state == .estimated })

    await api.holdNextTransactions()
    model.searchText = "sample"
    await api.held()
    #expect(model.isReloading)
    await api.releaseHeld()
    await model.pendingReload?.value
    #expect(!model.isReloading)

    await api.holdNextTransactions()
    let refresh = Task { await model.refresh() }
    await api.held()
    #expect(!model.isReloading, "pull to refresh shows the system's spinner")
    await api.releaseHeld()
    await refresh.value
    #expect(!model.isReloading)
  }

  @Test("a filter change that fails stops loading, keeps the rows and says the refresh failed")
  func reloadFails() async throws {
    let api = ScriptedAPI()
    let model = TimelineModel(api: api, now: { SampleData.now }, debounce: .zero, sleep: { _ in })
    await model.load()
    let before = model.sections
    await api.fail("transactions", with: APIError.offline)
    model.filters.state = .void
    await model.pendingReload?.value
    #expect(!model.isReloading && model.sections == before)
    #expect(model.refreshError == APIError.offline.userMessage)
    #expect(RefreshText.failed == "Couldn't refresh. Pull down to try again.")
  }

  @Test("opened for a place, an empty list is that place's; anything else narrowing it is a match")
  func emptyPlace() async throws {
    let place = TimelineScope(.account, id: "a1000000-0000-4000-8000-0000000000ff", name: "Sample wallet")
    let model = TimelineModel(api: MockNettAPI(), scope: place, now: { SampleData.now }, debounce: .zero, sleep: { _ in })
    #expect(model.emptyPlace == place, "before the first page: the place it opens on")
    await model.load()
    #expect(model.isFiltered && model.emptyPlace == place)
    model.filters.state = .estimated
    await model.pendingReload?.value
    #expect(model.emptyPlace == nil, "a filter of its own: Try fewer filters")
    model.clear(.state)
    await model.pendingReload?.value
    #expect(model.emptyPlace == place)
    model.searchText = "sample"
    await model.pendingReload?.value
    #expect(model.emptyPlace == nil, "a search: nothing matches it")
    #expect(TimelineModel(api: MockNettAPI(), now: { SampleData.now }).emptyPlace == nil, "not opened for a place")
  }
}
