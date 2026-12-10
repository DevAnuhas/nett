import Foundation
import Observation

/// The timeline (docs/ios/ARCHITECTURE.md §10.2; the web's /timeline): transactions newest first,
/// in sections by purchase day in the owner's time zone, with search, filters and paging by cursor.
///
/// - Nothing loads until `load()` (the screen's `.task`).
/// - Search waits `debounce` after the last keystroke (the web waits 250 ms), trimmed, at most 100
///   characters; filters reload at once. A response for an older query is dropped.
/// - The rows answer `shown`, the query whose first page last landed. A reload that is cancelled or
///   superseded never counts as shown, so the reload after it always brings the rows to the
///   current filters and search (`pendingReload` is that one reload).
/// - `refresh()` keeps the rows on screen while it runs and reports a failure apart.
/// - A filter or search change keeps the rows on screen until its page lands, and says it is
///   loading meanwhile (`isReloading`), so a new chip never sits over rows that don't match it.
@MainActor
@Observable
public final class TimelineModel {
  public enum Phase: Equatable, Sendable {
    case idle
    case loading
    case loaded
    case failed(String)
  }

  /// What the rows are narrowed to. `kind` has no control on the web (contract only); `personId`
  /// comes only from a scope (Person "See all"). `from` / `to` are purchase dates (the owner's
  /// calendar days, as the web's From / To), either end open; set both with `setDates`.
  public struct Filters: Hashable, Sendable {
    public var accountId: String?
    public var categoryId: String?
    public var personId: String?
    public var state: TxnState?
    public var kind: TxnKind?
    public var from: LocalDate?
    public var to: LocalDate?

    public init(
      accountId: String? = nil, categoryId: String? = nil, personId: String? = nil, state: TxnState? = nil,
      kind: TxnKind? = nil, from: LocalDate? = nil, to: LocalDate? = nil
    ) {
      self.accountId = accountId
      self.categoryId = categoryId
      self.personId = personId
      self.state = state
      self.kind = kind
      self.from = from
      self.to = to
    }

    public var isActive: Bool { self != Filters() }
  }

  /// What a first page asks for: the search as sent (`normalisedSearch`) and the filters.
  struct Query: Equatable, Sendable {
    var search: String?
    var filters: Filters
  }

  public struct Row: Identifiable, Equatable, Sendable {
    public var item: TransactionListItem
    public var title: String
    public var subtitle: String?
    public var id: String { item.id }
  }

  public struct Section: Identifiable, Equatable, Sendable {
    /// The purchase date, `YYYY-MM-DD`.
    public var id: String
    public var heading: String
    public var rows: [Row]
  }

  public static let pageSize = 50
  public static let maxSearchLength = 100

  public private(set) var phase: Phase = .idle
  public private(set) var sections: [Section] = []
  public private(set) var nextCursor: String?
  public private(set) var isLoadingMore = false
  /// A failed "load older" page; the rows already shown stay.
  public private(set) var loadMoreError: String?
  /// A failed pull-to-refresh; the rows already shown stay.
  public private(set) var refreshError: String?
  /// A filter or search change is reading its first page while the rows for the last query stay
  /// on screen (a pull to refresh has the system's own spinner, so it does not count).
  public private(set) var isReloading = false
  /// Places to filter by (bank, card, cash, wallet, investment), and categories.
  public private(set) var accountOptions: [NamedRef] = []
  public private(set) var categoryOptions: [NamedRef] = []
  public private(set) var timeZone: TimeZone

  /// Typed into `.searchable`; reloads `debounce` after the last change.
  public var searchText = "" {
    didSet { if searchText != oldValue { scheduleSearch() } }
  }

  /// Reloads on a change once loading has begun; before `load()` there is nothing to refresh, and
  /// `load()` reads the filters as they are then. (`@Observable` runs this `didSet` for the
  /// assignment in `init` too: a scope's filters must not start a read that races `load()`'s.)
  public var filters = Filters() {
    didSet { if filters != oldValue, phase != .idle { reloadNow() } }
  }

  /// The search or filter reload in flight (tests await it).
  private(set) var pendingReload: Task<Void, Never>?

  private let api: any NettAPI
  private let now: @Sendable () -> Date
  private let debounce: Duration
  private let sleep: @Sendable (Duration) async throws -> Void
  private var items: [TransactionListItem] = []
  private var ownPlaces: [String]?
  /// Bumped by every new query, so an older query's response is dropped.
  private var generation = 0
  /// The query the rows on screen answer; set only when its first page lands.
  private var shown: Query?

  /// The place the timeline was opened for, if any (its name labels the chip).
  public let scope: TimelineScope?

  public init(
    api: any NettAPI,
    scope: TimelineScope? = nil,
    now: @escaping @Sendable () -> Date = { Date() },
    debounce: Duration = .milliseconds(250),
    sleep: @escaping @Sendable (Duration) async throws -> Void = { try await Task.sleep(for: $0) }
  ) {
    self.api = api
    self.scope = scope
    self.now = now
    self.debounce = debounce
    self.sleep = sleep
    timeZone = .current  // until the profile says the owner's
    filters = scope?.filters ?? Filters()
  }

  /// The active filters as chips above the rows, each clearable (`clear(_:)`).
  public var chips: [TimelineFilterChip] {
    var chips: [TimelineFilterChip] = []
    if let id = filters.accountId {
      chips.append(.init(field: .account, label: "Account: \(name(of: id, in: accountOptions, scoped: .account))"))
    }
    if let id = filters.personId {
      chips.append(.init(field: .person, label: "Person: \(name(of: id, in: [], scoped: .person))"))
    }
    if let id = filters.categoryId {
      chips.append(.init(field: .category, label: "Category: \(name(of: id, in: categoryOptions, scoped: .category))"))
    }
    if let state = filters.state { chips.append(.init(field: .state, label: "State: \(TransactionText.stateName(state))")) }
    if let kind = filters.kind { chips.append(.init(field: .kind, label: "Kind: \(TransactionText.kindName(kind))")) }
    if let dates = TimelineDates.label(from: filters.from, to: filters.to, today: today) {
      chips.append(.init(field: .dates, label: dates, spoken: TimelineDates.spoken(dates)))
    }
    return chips
  }

  /// Removes one filter (its chip's clear button).
  public func clear(_ field: TimelineFilterChip.Field) {
    switch field {
    case .account: filters.accountId = nil
    case .person: filters.personId = nil
    case .category: filters.categoryId = nil
    case .state: filters.state = nil
    case .kind: filters.kind = nil
    case .dates: setDates(from: nil, to: nil)
    }
  }

  /// Narrows to purchase dates `from`…`to` (either may be nil; both nil clears), in one reload.
  /// Ends given the wrong way round are swapped.
  public func setDates(from: LocalDate?, to: LocalDate?) {
    var next = filters
    if let from, let to, from > to {
      next.from = to
      next.to = from
    } else {
      next.from = from
      next.to = to
    }
    filters = next
  }

  private func name(of id: String, in options: [NamedRef], scoped kind: TimelineScope.Kind) -> String {
    if let scope, scope.kind == kind, scope.id == id { return scope.name }
    return options.first { $0.id == id }?.name ?? "chosen"
  }

  public var today: LocalDate { LocalDate(containing: now(), in: timeZone) }
  public var isEmpty: Bool { phase == .loaded && sections.isEmpty }
  /// Whether the rows shown are narrowed (before anything is shown: whether they will be).
  public var isFiltered: Bool {
    let query = shown ?? wanted
    return query.filters.isActive || query.search != nil
  }
  public var hasMore: Bool { nextCursor != nil }

  /// The place the timeline was opened for, when it is all that narrows the rows (no other filter,
  /// no search): an empty list then says the place has nothing yet, not that nothing matches.
  public var emptyPlace: TimelineScope? {
    guard let scope else { return nil }
    let query = shown ?? wanted
    return query.filters == scope.filters && query.search == nil ? scope : nil
  }

  // MARK: - Loading

  /// The first load: the owner's time zone, the filter options and the first page. Again after a
  /// failure; a no-op once loaded (pull to refresh instead).
  public func load() async {
    switch phase {
    case .loading, .loaded: return
    case .idle, .failed: break
    }
    phase = .loading
    async let profile = try? api.me()
    async let accounts = try? api.accounts()
    if let zone = await profile.flatMap({ TimeZone(identifier: $0.timeZone) }) { timeZone = zone }
    applyOptions(await accounts)
    await fetchFirstPage(showLoading: true)
  }

  /// Pull to refresh: the first page again, keeping what is shown until it arrives.
  public func refresh() async {
    pendingReload?.cancel()
    if case .loaded = phase {
      await fetchFirstPage(showLoading: false)
    } else {
      phase = .idle
      await load()
    }
  }

  /// The next page, when there is one and none is loading.
  public func loadMore() async {
    guard phase == .loaded, let cursor = nextCursor, let shown, !isLoadingMore else { return }
    let token = generation
    isLoadingMore = true
    loadMoreError = nil
    defer { if token == generation { isLoadingMore = false } }
    do {
      let page = try await api.transactions(request(shown, cursor: cursor))
      guard token == generation else { return }
      let known = Set(items.map(\.id))
      items += page.items.filter { !known.contains($0.id) }
      nextCursor = page.nextCursor
      rebuild()
    } catch {
      guard token == generation else { return }
      loadMoreError = MoneyFeatures.message(error)
    }
  }

  /// Puts the filters and search back to none.
  public func clearFilters() {
    searchText = ""
    filters = Filters()
  }

  // MARK: - Queries

  /// The filters and the search as typed now.
  var wanted: Query { Query(search: Self.normalisedSearch(searchText), filters: filters) }

  /// The request for the current filters and search (a first page when `cursor` is nil).
  func query(cursor: String?) -> TransactionFilter { request(wanted, cursor: cursor) }

  func request(_ query: Query, cursor: String?) -> TransactionFilter {
    let filters = query.filters
    return TransactionFilter(
      accountId: filters.accountId, categoryId: filters.categoryId, personId: filters.personId,
      state: filters.state.map { [$0] }, kind: filters.kind.map { [$0] },
      from: filters.from?.description, to: filters.to?.description,
      search: query.search, limit: Self.pageSize, cursor: cursor)
  }

  /// The search as sent: trimmed, at most 100 characters, nil when empty.
  static func normalisedSearch(_ text: String) -> String? {
    let trimmed = String(text.trimmingCharacters(in: .whitespacesAndNewlines).prefix(maxSearchLength))
    return trimmed.isEmpty ? nil : trimmed
  }

  private func scheduleSearch() {
    pendingReload?.cancel()
    let delay = debounce
    let sleep = sleep
    pendingReload = Task { [weak self] in
      do { try await sleep(delay) } catch { return }
      guard !Task.isCancelled, let self else { return }
      await self.applySearchAndFetch()
    }
  }

  /// Fetches unless the rows already answer the query as it is now (the same search typed again).
  private func applySearchAndFetch() async {
    guard wanted != shown || phase != .loaded else { return }
    await fetchFirstPage(showLoading: phase != .loaded, marksReload: phase == .loaded)
  }

  /// A reload cancelled before it starts (a later change replaced it) sends nothing.
  private func reloadNow() {
    pendingReload?.cancel()
    pendingReload = Task { [weak self] in
      guard !Task.isCancelled, let self else { return }
      await self.fetchFirstPage(showLoading: false, marksReload: self.phase == .loaded)
    }
  }

  /// Every first-page fetch sends the search as typed now (a filter change or refresh replaces a
  /// search still waiting for its debounce). Its query counts as shown only once its page lands.
  /// `marksReload`: a filter or search change over rows already shown (`isReloading` until it ends,
  /// unless a newer fetch has replaced it).
  private func fetchFirstPage(showLoading: Bool, marksReload: Bool = false) async {
    generation += 1
    let token = generation
    let query = wanted
    if showLoading { phase = .loading }
    isReloading = marksReload
    defer { if token == generation { isReloading = false } }
    refreshError = nil
    loadMoreError = nil
    isLoadingMore = false
    do {
      let page = try await api.transactions(request(query, cursor: nil))
      guard token == generation else { return }
      items = page.items
      nextCursor = page.nextCursor
      shown = query
      rebuild()
      phase = .loaded
    } catch {
      guard token == generation else { return }
      guard let message = MoneyFeatures.message(error) else {
        // Cancelled (the screen went away): a first load runs again when it comes back.
        if phase == .loading { phase = .idle }
        return
      }
      if case .loaded = phase {
        refreshError = message
      } else {
        phase = .failed(message)
      }
    }
  }

  // MARK: - Sections

  private func applyOptions(_ view: AccountsView?) {
    guard let view else {
      ownPlaces = nil
      return
    }
    ownPlaces = view.accounts.map(\.name)
    let moneyKinds: Set<AccountKind> = [.bank, .creditCard, .cash, .wallet, .investment]
    accountOptions = view.accounts.filter { moneyKinds.contains($0.kind) && !$0.archived }
      .map { NamedRef(id: $0.id, name: $0.name) }
    categoryOptions = view.categories.map(\.ref)
  }

  private func rebuild() {
    sections = Self.sections(items, today: today, ownPlaces: ownPlaces, scopedTo: shown?.filters.accountId)
  }

  /// Rows grouped by purchase day in the order they arrive (newest first); a day that comes back
  /// later in the list joins its section, so section ids never repeat.
  static func sections(
    _ items: [TransactionListItem], today: LocalDate, ownPlaces: [String]?, scopedTo: String?
  ) -> [Section] {
    var order: [String] = []
    var rows: [String: [Row]] = [:]
    for item in items {
      let title = TimelineText.title(for: item, ownPlaces: ownPlaces)
      let row = Row(item: item, title: title, subtitle: TimelineText.subtitle(for: item, title: title, scopedTo: scopedTo))
      if rows[item.purchaseDate] == nil { order.append(item.purchaseDate) }
      rows[item.purchaseDate, default: []].append(row)
    }
    return order.map { date in
      Section(
        id: date, heading: LocalDate(date).map { TimelineText.dayHeading($0, today: today) } ?? date,
        rows: rows[date] ?? [])
    }
  }
}
