import Foundation

/// Everything the mock knows, as plain values. `MockNettAPI` serves reads from it and applies
/// writes to it so the screens stay consistent: answering a group removes its questions and saves
/// a rule; undoing the rule brings them back; a cash count moves the cash balance; a spend lowers
/// Safe to spend. Errors are the `APIError`s the real API would send for the same mistakes.
struct MockState: Sendable {
  var now: Date
  let timeZone: TimeZone
  var profile: ProfileView
  var accounts: [AccountSummary]
  var aliases: [String: [AccountAliasInput]] = [:]
  var categories: [NamedPlace]
  var incomeSources: [NamedPlace]
  var people: [PersonBalance]
  /// Newest first.
  var transactions: [TransactionDetail]
  var questions: [MockQuestion]
  /// Group keys answered as a group in the current backlog ("Teach nett: 3 of 9").
  var taughtGroupKeys: Set<String>
  var rules: [RuleView]
  /// What undoing a rule restores, by rule id.
  var undoRecords: [String: UndoRecord] = [:]
  var imports: [ImportResult]
  /// Statement bytes imported so far (base64) -> their import id: the same file again is a duplicate.
  var importedContents: [String: String] = [:]
  var plan: PlanView
  var savingsStatus: SavingsStatus = .proposed
  var goals: [GoalView]
  var holdings: [HoldingView]
  var devices: [DeviceView]
  /// Bank SMS senders bound to accounts (none in the sample workspace).
  var smsSenders: [SmsSender] = []
  var pushTokens: Set<String> = []
  var tokens: [AgentTokenView]
  var grants: [OAuthGrantView]
  /// Newest first.
  var auditLog: [AuditEntryView]
  var serial = 0
  /// Outcomes the next deletions answer, in order, once past the phrase and the demo (tests and
  /// previews); empty: the account goes.
  var deletionScript: [DeleteAccountAnswer] = []
  /// The account was deleted: every call is then refused, as the server refuses its ended session.
  var isAccountDeleted = false
  /// Set: Explain and Answer refuse with `ai_unavailable` for this reason (previews of the fallback).
  var aiUnavailable: AIUnavailableReason?
  /// AI proposals by id (`MockState+AI.swift`).
  var proposals: [String: MockProposal] = [:]
  /// How the next Explains answer (previews and tests); nil: a confirmable split at once.
  var explainScript: MockExplainScript?
  /// What Nett remembers, newest first.
  var memoryFacts: [MemoryFact] = []
  /// The disclosure version the server holds as current (tests move it on to see an older build).
  var disclosureVersion = AIDisclosure.current.version
  /// The server's `existingPeopleNeedNotice` (on, as `AI_POLICY` has it): with it off, no consent
  /// at all counts as agreed.
  var existingPeopleNeedNotice = true

  /// Whether a consent counts, by the server's rule (packages/server/src/ai/consent.ts,
  /// `consentCounts`).
  func consentCounts(_ consent: AIConsent?) -> Bool {
    if consent?.version == disclosureVersion { return true }
    return consent == nil && !existingPeopleNeedNotice
  }

  /// The profile's AI verdict and version, read again after a change to the consent or the policy.
  mutating func refreshAIVerdict() {
    profile.aiConsented = consentCounts(profile.aiConsent)
    profile.aiDisclosureVersion = disclosureVersion
  }

  struct UndoRecord: Sendable {
    var questions: [MockQuestion]
    var transactions: [TransactionDetail]
    var taughtGroupKey: String?
  }

  /// The sample's starting state.
  static func sample(now: Date = SampleData.now) -> MockState {
    let timeline = SampleData.buildTimeline()
    var state = MockState(
      now: now, timeZone: SampleData.timeZone, profile: SampleData.startingProfile, accounts: SampleData.startingAccounts,
      categories: SampleData.categories, incomeSources: SampleData.incomeSources, people: SampleData.startingPeople,
      transactions: timeline.transactions, questions: timeline.questions, taughtGroupKeys: ["merchant:SAMPLE SUPERMARKET"],
      rules: SampleData.startingRules(transactions: timeline.transactions), imports: SampleData.startingImports,
      plan: SampleData.startingPlan, goals: SampleData.startingGoals, holdings: SampleData.startingHoldings,
      devices: SampleData.startingDevices, tokens: SampleData.startingTokens, grants: SampleData.startingGrants,
      auditLog: SampleData.startingAudit)
    state.refreshPendingCounts()
    return state
  }

  var today: LocalDate { LocalDate(containing: now, in: timeZone) }
  var currency: String { profile.baseCurrency }

  // MARK: - Reads

  func home(queueLimit: Int?) throws(APIError) -> HomeView {
    let limit = try Self.limit(queueLimit, default: 6, max: 20)
    return HomeView(
      safeToSpend: safeToSpend(), accounts: accounts.filter { !$0.archived }, holdings: holdings,
      queue: reviewQueue(limit: limit),
      cycleSpending: try spending(SpendingQuery(groupBy: .category)),
      profile: .init(
        displayName: profile.displayName, baseCurrency: profile.baseCurrency, timeZone: profile.timeZone,
        isDemo: profile.isDemo))
  }

  func accountsView() -> AccountsView {
    AccountsView(
      accounts: accounts, categories: categories, incomeSources: incomeSources,
      people: people.map { NamedPlace(id: $0.personId, name: $0.name, systemRole: nil) })
  }

  /// `GET /v1/questions/:id`: an open question (a group member too); anything else is 404 (B-008).
  func question(id: String) throws(APIError) -> QuestionCard {
    guard let open = questions.first(where: { $0.card.id == id }) else {
      throw .notFound("This question is no longer open.")
    }
    return open.card
  }

  func account(id: String) throws(APIError) -> AccountDetail {
    guard let account = accounts.first(where: { $0.id == id }) else { throw .notFound("No account \(id).") }
    return AccountDetail(account: account, recent: try transactions(TransactionFilter(accountId: id, limit: 20)))
  }

  func transactions(_ filter: TransactionFilter) throws(APIError) -> Page<TransactionListItem> {
    let limit = try Self.limit(filter.limit, default: 50, max: 200)
    var offset = 0
    if let cursor = filter.cursor {
      guard cursor.hasPrefix("offset:"), let value = Int(cursor.dropFirst(7)), value >= 0 else {
        throw .invalidInput("That page cursor is not valid.")
      }
      offset = value
    }
    let search = filter.search?.lowercased()
    let matching = transactions.filter { detail in
      (filter.accountId == nil || detail.lines.contains { $0.accountId == filter.accountId })
        && (filter.categoryId == nil || detail.lines.contains { $0.accountId == filter.categoryId })
        && (filter.personId == nil || detail.lines.contains { $0.accountId == filter.personId })
        && (filter.projectId == nil || detail.projectId == filter.projectId)
        && (filter.state.map { $0.contains(detail.state) } ?? true)
        && (filter.kind.map { $0.contains(detail.kind) } ?? true)
        && (filter.from.map { detail.purchaseDate >= $0 } ?? true)
        && (filter.to.map { detail.purchaseDate <= $0 } ?? true)
        && (filter.minAbsMinor.map { detail.amount.minor.magnitude >= $0.magnitude } ?? true)
        && (search.map { search in
          detail.description.lowercased().contains(search) || (detail.merchant?.lowercased().contains(search) ?? false)
        } ?? true)
    }
    let page = matching.dropFirst(offset).prefix(limit).map(\.listItem)
    let end = offset + page.count
    return Page(items: Array(page), nextCursor: end < matching.count ? "offset:\(end)" : nil)
  }

  func transaction(id: String) throws(APIError) -> TransactionDetail {
    guard let detail = transactions.first(where: { $0.id == id }) else { throw .notFound("No transaction \(id).") }
    return detail
  }

  /// Groups (2+ open questions on one merchant) by total, then everything else in order.
  func reviewQueue(limit: Int) -> ReviewQueue {
    var byKey: [String: [MockQuestion]] = [:]
    for question in questions {
      if let key = question.groupKey { byKey[key, default: []].append(question) }
    }
    let groupedKeys = Set(byKey.filter { $0.value.count >= 2 }.keys)
    let groups = groupedKeys.compactMap { key in byKey[key].flatMap { group(key: key, members: $0) } }
      .sorted { ($0.total.minor, $0.count, $1.key) > ($1.total.minor, $1.count, $0.key) }
    let singles = questions.filter { question in question.groupKey.map { !groupedKeys.contains($0) } ?? true }
      .map(\.card)
    let progress = groups.isEmpty ? nil : ReviewProgress(taught: taughtGroupKeys.count, total: taughtGroupKeys.count + groups.count)
    return ReviewQueue(groups: Array(groups.prefix(limit)), singles: Array(singles.prefix(limit)), progress: progress)
  }

  private func group(key: String, members: [MockQuestion]) -> QuestionGroup? {
    let newestFirst = members.sorted { $0.card.createdAt > $1.card.createdAt }
    guard let representative = newestFirst.first else { return nil }
    let samples = newestFirst.compactMap(\.card.transaction)
    let dates = samples.map(\.purchaseDate).sorted()
    let total = members.reduce(Int64(0)) { $0 + abs($1.card.amount?.minor ?? 0) }
    return QuestionGroup(
      key: key, label: representative.groupLabel ?? key, kind: representative.card.kind, count: members.count,
      total: Money(minor: total, currency: currency), firstDate: dates.first ?? today.description,
      lastDate: dates.last ?? today.description, options: representative.card.options,
      bestOptionId: representative.card.bestOptionId, representativeQuestionId: representative.card.id,
      sample: Array(samples.prefix(3)))
  }

  func importResult(id: String) throws(APIError) -> ImportResult {
    guard let result = imports.first(where: { $0.importId == id }) else { throw .notFound("No import \(id).") }
    return result
  }

  func importStatus(limit: Int?) throws(APIError) -> ImportStatusView {
    let limit = try Self.limit(limit, default: 20, max: 100)
    let statementPlaces = accounts.filter { ($0.kind == .bank || $0.kind == .creditCard) && !$0.archived }
    return ImportStatusView(
      imports: Array(imports.sorted { $0.createdAt > $1.createdAt }.prefix(limit)),
      accounts: statementPlaces.map { account in
        .init(
          id: account.id, name: account.name, verifiedAsOf: account.verification?.verifiedAsOf,
          estimatedSince: account.verification?.estimatedSince, pendingCount: account.verification?.pendingCount ?? 0)
      })
  }

  func planScreen() throws(APIError) -> PlanScreen {
    PlanScreen(plan: try planView(), safeToSpend: safeToSpend(), goals: goals, holdings: holdings)
  }

  /// The plan with caps and projects showing this cycle's spending.
  func planView() throws(APIError) -> PlanView {
    var view = plan
    let byCategory = try spending(SpendingQuery(groupBy: .category))
    for index in view.caps.indices {
      let spent = byCategory.groups.first { $0.key == view.caps[index].categoryId }?.total.minor ?? 0
      view.caps[index].spent = Money(minor: spent, currency: currency)
    }
    for index in view.projects.indices {
      let spent = transactions.filter { $0.projectId == view.projects[index].id && $0.state != .void }
        .reduce(Int64(0)) { $0 + max(-$1.amount.minor, 0) }
      view.projects[index].spent = Money(minor: spent, currency: currency)
    }
    return view
  }

  func spending(_ query: SpendingQuery) throws(APIError) -> SpendingReport {
    let from = query.from ?? SampleData.cycleStart
    let to = query.to ?? SampleData.cycleEnd
    guard LocalDate(from) != nil, LocalDate(to) != nil, from <= to else {
      throw .invalidInput("Give from and to as YYYY-MM-DD, from on or before to.")
    }
    let spends = personalSpends(from: from, to: to, includeProjects: query.includeProjects ?? false)
    var totals: [String: (label: String, minor: Int64, count: Int)] = [:]
    for (detail, minor) in spends {
      let (key, label) = groupKey(detail, by: query.groupBy ?? .category)
      let current = totals[key] ?? (label, 0, 0)
      totals[key] = (label, current.minor + minor, current.count + 1)
    }
    let groups = totals.map { key, value in
      let cap = plan.caps.first { $0.categoryId == key }?.cap
      return SpendingReport.Group(
        key: key, label: value.label, total: Money(minor: value.minor, currency: currency), count: value.count, cap: cap,
        capUsedBps: cap.flatMap { $0.minor > 0 ? Int(value.minor * 10_000 / $0.minor) : nil })
    }.sorted { ($0.total.minor, $1.key) > ($1.total.minor, $0.key) }
    let total = groups.reduce(Int64(0)) { $0 + $1.total.minor }
    return SpendingReport(from: from, to: to, currency: currency, total: Money(minor: total, currency: currency), groups: groups)
  }

  private func groupKey(_ detail: TransactionDetail, by groupBy: SpendingGroupBy) -> (String, String) {
    switch groupBy {
    case .category:
      let line = detail.lines.first { $0.accountKind == .expense }
      return (line?.accountId ?? SampleData.Ids.uncategorised, line?.accountName ?? "Uncategorised")
    case .merchant: return (detail.merchant ?? detail.description, detail.merchant ?? detail.description)
    case .project:
      let name = plan.projects.first { $0.id == detail.projectId }?.name ?? "No project"
      return (detail.projectId ?? "none", name)
    case .day: return (detail.purchaseDate, detail.purchaseDate)
    }
  }

  /// Personal spending: money out of spendable places on purchases, fees, cash gaps and my share
  /// of shared bills, less refunds; no transfers, income or (by default) project spending.
  func personalSpends(from: String, to: String, includeProjects: Bool) -> [(TransactionDetail, Int64)] {
    let spendingKinds: Set<TxnKind> = [.purchase, .fee, .cashGap, .sharedBill, .tax, .refund]
    return transactions.compactMap { detail in
      guard
        detail.state != .void, spendingKinds.contains(detail.kind), detail.purchaseDate >= from,
        detail.purchaseDate <= to, includeProjects || detail.projectId == nil
      else { return nil }
      let mine = detail.lines.filter { $0.accountKind == .expense }.reduce(Int64(0)) { $0 + $1.amount.minor }
      return mine == 0 ? nil : (detail, mine)
    }
  }

  /// Safe to spend for today, from this cycle's income, savings, reserved bills and spending.
  func safeToSpend() -> SafeToSpend {
    let todayText = today.description
    let daysLeft = max((LocalDate(SampleData.cycleEnd)?.daysSinceEpoch ?? 0) - today.daysSinceEpoch + 1, 1)
    let spends = personalSpends(from: SampleData.cycleStart, to: SampleData.cycleEnd, includeProjects: false)
    let spent = spends.reduce(Int64(0)) { $0 + $1.1 }
    let spentToday = spends.filter { $0.0.purchaseDate == todayText }.reduce(Int64(0)) { $0 + $1.1 }
    let income = plan.incomeProfiles.first?.expected?.minor ?? 0
    let savings = savingsStatus == .skipped ? 0 : plan.savings.value
    let remaining = income - savings - plan.reserved.minor - spent
    let budgetToday = (remaining + spentToday) / Int64(daysLeft)
    let spendable = accounts.filter { $0.isSpendable && !$0.archived && $0.verification?.balanceKnown != false }
      .reduce(Int64(0)) { $0 + ($1.balances.first { $0.currency == currency }?.minor ?? 0) }
    let money = { (minor: Int64) in Money(minor: minor, currency: self.currency) }
    let explanation = remaining >= 0
      ? "\(MoneyFormatter.formatWhole(money(remaining))) left for \(daysLeft) days, after savings and reserved bills."
      : "This cycle is \(MoneyFormatter.formatWhole(money(-remaining))) over the plan."
    return SafeToSpend(
      today: money(max(budgetToday - spentToday, 0)), overBy: remaining < 0 ? money(-remaining) : nil,
      cycle: .init(
        id: SampleData.Ids.cycle, startsOn: SampleData.cycleStart, endsOn: SampleData.cycleEnd, daysLeft: daysLeft,
        income: money(income), savings: .init(proposed: money(plan.savings.value), status: savingsStatus),
        reserved: plan.reserved, spentPersonal: money(spent), spentToday: money(spentToday), remaining: money(remaining)),
      provisional: false, spendableBalance: money(spendable), explanation: explanation)
  }

  func auditEntries(limit: Int?, before: Int64?) throws(APIError) -> [AuditEntryView] {
    let limit = try Self.limit(limit, default: 50, max: 200)
    if let before, before < 1 { throw .invalidInput("before must be an audit id.") }
    let newestFirst = auditLog.sorted { $0.id > $1.id }
    return Array(newestFirst.filter { entry in before.map { entry.id < $0 } ?? true }.prefix(limit))
  }

  // MARK: - Helpers

  /// A page size: the default when nil, `invalidInput` outside 1...max.
  static func limit(_ value: Int?, default fallback: Int, max: Int) throws(APIError) -> Int {
    guard let value else { return fallback }
    guard (1...max).contains(value) else { throw .invalidInput("limit must be between 1 and \(max).") }
    return value
  }

  mutating func nextId(_ prefix: String) -> String {
    serial += 1
    return SampleData.uuid(prefix, 10_000 + serial)
  }

  /// Statement places count the estimated lines after their checkpoint.
  mutating func refreshPendingCounts() {
    for index in accounts.indices where accounts[index].verification != nil {
      let id = accounts[index].id
      accounts[index].verification?.pendingCount = transactions.filter { detail in
        detail.state == .estimated && detail.lines.contains { $0.accountId == id }
      }.count
    }
  }

  mutating func record(_ action: String, target: String?, id: String?) {
    let nextAudit = (auditLog.map(\.id).max() ?? 0) + 1
    auditLog.insert(
      AuditEntryView(
        id: nextAudit, at: now, actorType: .web, actorLabel: "Nett for iPhone", action: "app.\(action)", targetType: target,
        targetId: id, outcome: .ok),
      at: 0)
  }
}
