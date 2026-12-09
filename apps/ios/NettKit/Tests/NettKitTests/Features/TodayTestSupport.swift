import Foundation
import Synchronization
import Testing
@testable import NettKit

/// `MockNettAPI` with two extra powers for the Home / Questions / widget tests, and no sleeps:
///
/// - **hold** a method: its next call stops until `release`, so a test can act while it is in
///   flight. A held queue read is taken when the call starts (a read that began before an answer
///   finished), then held.
/// - **fail** one method's next call, whatever else runs at the same time.
///
/// It also records the requests the view models send.
actor GatedAPI: NettAPI {
  enum Method: Hashable, Sendable {
    case home, plan, reviewQueue, answerGroup, answerQuestion, undoRule, question, explain, confirm
    case updateMe, updateMemoryFact, deleteMemoryFact, memory, beforeRevokeDevice, revokeDevice, registerPushToken
    case bankSMSCapture
    case accounts, institutions
  }

  let mock: MockNettAPI
  /// How many coming calls of each method wait at the gate.
  private var armed: [Method: Int] = [:]
  /// Calls waiting at the gate, oldest first: `release` lets the oldest through.
  private var held: [Method: [CheckedContinuation<Void, Never>]] = [:]
  private var arrivals: [Method: [CheckedContinuation<Void, Never>]] = [:]
  private var failures: [Method: APIError] = [:]
  private(set) var groupInputs: [AnswerGroupInput] = []
  private(set) var answers: [(id: String, answer: QuestionAnswer)] = []
  private(set) var calls: [Method] = []

  init(mock: MockNettAPI = MockNettAPI()) {
    self.mock = mock
  }

  /// The next call of `method` waits at the gate (call it twice to hold two).
  func hold(_ method: Method) { armed[method, default: 0] += 1 }

  /// Returns once `count` held calls of `method` are waiting.
  func arrived(_ method: Method, count: Int = 1) async {
    while (held[method]?.count ?? 0) < count {
      await withCheckedContinuation { arrivals[method, default: []].append($0) }
    }
  }

  /// Lets the oldest held call of `method` through.
  func release(_ method: Method) {
    guard var waiting = held[method], !waiting.isEmpty else { return }
    let first = waiting.removeFirst()
    held[method] = waiting
    first.resume()
  }

  func fail(_ method: Method, with error: APIError) { failures[method] = error }

  private func enter(_ method: Method) async throws(APIError) {
    calls.append(method)
    if let count = armed[method], count > 0 {
      armed[method] = count - 1
      await withCheckedContinuation { continuation in
        held[method, default: []].append(continuation)
        for arrival in arrivals.removeValue(forKey: method) ?? [] { arrival.resume() }
      }
    }
    if let error = failures.removeValue(forKey: method) { throw error }
  }

  // MARK: Gated

  func home(queueLimit: Int?) async throws -> HomeView {
    try await enter(.home)
    return try await mock.home(queueLimit: queueLimit)
  }

  func plan() async throws -> PlanScreen {
    try await enter(.plan)
    return try await mock.plan()
  }

  func reviewQueue(limit: Int?) async throws -> ReviewQueue {
    let read = try await mock.reviewQueue(limit: limit)
    try await enter(.reviewQueue)
    return read
  }

  func merchantLogos(limit: Int?) async throws -> [String: String] { try await mock.merchantLogos(limit: limit) }

  func answerQuestion(id: String, _ answer: QuestionAnswer) async throws -> AnswerQuestionResult {
    answers.append((id, answer))
    try await enter(.answerQuestion)
    return try await mock.answerQuestion(id: id, answer)
  }

  func answerGroup(_ input: AnswerGroupInput) async throws -> AnswerGroupResult {
    groupInputs.append(input)
    try await enter(.answerGroup)
    return try await mock.answerGroup(input)
  }

  func undoRule(id: String) async throws -> UndoRuleResult {
    try await enter(.undoRule)
    return try await mock.undoRule(id: id)
  }

  // MARK: Passed through

  func me() async throws -> ProfileView { try await mock.me() }
  func updateMe(_ patch: ProfilePatch) async throws -> ProfileView {
    try await enter(.updateMe)
    return try await mock.updateMe(patch)
  }
  func accounts() async throws -> AccountsView {
    try await enter(.accounts)
    return try await mock.accounts()
  }
  func account(id: String) async throws -> AccountDetail { try await mock.account(id: id) }
  func createAccount(_ input: CreateAccountInput) async throws -> AccountSummary { try await mock.createAccount(input) }
  func institutions() async throws -> [InstitutionView] {
    try await enter(.institutions)
    return try await mock.institutions()
  }
  func transactions(_ filter: TransactionFilter) async throws -> Page<TransactionListItem> {
    try await mock.transactions(filter)
  }
  func transaction(id: String) async throws -> TransactionDetail { try await mock.transaction(id: id) }
  func addTransaction(_ input: AddTransactionInput) async throws -> TransactionDetail {
    try await mock.addTransaction(input)
  }
  func editTransaction(id: String, _ input: EditTransactionInput) async throws -> TransactionDetail {
    try await mock.editTransaction(id: id, input)
  }
  func rules() async throws -> [RuleView] { try await mock.rules() }
  func refilePreview(id: String, categoryId: String) async throws -> RefilePreview {
    try await mock.refilePreview(id: id, categoryId: categoryId)
  }
  func refile(id: String, categoryId: String) async throws -> RefileResult {
    try await mock.refile(id: id, categoryId: categoryId)
  }
  func workspace() async throws -> WorkspaceView { try await mock.workspace() }
  func resetWorkspace(_ input: ResetWorkspaceInput) async throws -> ResetWorkspaceResult {
    try await mock.resetWorkspace(input)
  }
  func accountDeletion() async throws -> AccountDeletionView { try await mock.accountDeletion() }
  func deleteAccount(_ input: DeleteAccountInput) async throws -> DeleteAccountAnswer {
    try await mock.deleteAccount(input)
  }
  /// Held like the others: a held answer comes back when released, cancelled or not (a reply
  /// already on its way).
  func explainQuestion(id: String, _ input: ExplainInput) async throws -> ExplainResult {
    try await enter(.explain)
    return try await mock.explainQuestion(id: id, input)
  }
  func answerProposal(id: String, _ input: AnswerProposalInput) async throws -> ExplainResult {
    try await mock.answerProposal(id: id, input)
  }
  func confirmProposal(id: String, version: Int) async throws -> ConfirmResult {
    try await enter(.confirm)
    return try await mock.confirmProposal(id: id, version: version)
  }
  func undoProposal(id: String, version: Int) async throws -> UndoProposalResult {
    try await mock.undoProposal(id: id, version: version)
  }
  func rememberProposal(id: String) async throws -> RememberResult { try await mock.rememberProposal(id: id) }
  /// The list as it is when the call starts: a held read answers with it after the gate opens.
  func memory() async throws -> [MemoryFact] {
    let read = try await mock.memory()
    try await enter(.memory)
    return read
  }
  func updateMemoryFact(id: String, _ patch: MemoryFactPatch) async throws -> MemoryFact {
    try await enter(.updateMemoryFact)
    return try await mock.updateMemoryFact(id: id, patch)
  }
  func deleteMemoryFact(id: String) async throws {
    try await enter(.deleteMemoryFact)
    try await mock.deleteMemoryFact(id: id)
  }
  func importStatement(_ input: StatementUpload) async throws -> ImportResult { try await mock.importStatement(input) }
  func importResult(id: String) async throws -> ImportResult { try await mock.importResult(id: id) }
  func attachReceipt(_ input: ReceiptUpload) async throws -> AttachReceiptResult { try await mock.attachReceipt(input) }
  func recordCashCount(_ input: RecordCashCountInput) async throws -> CashCountResult {
    try await mock.recordCashCount(input)
  }
  func people() async throws -> [PersonBalance] { try await mock.people() }
  func settlePerson(_ input: SettlePersonInput) async throws -> TransactionDetail { try await mock.settlePerson(input) }
  func setPlan(_ input: SetPlanInput) async throws -> PlanView { try await mock.setPlan(input) }
  func recurringCharges() async throws -> RecurringCharges { try await mock.recurringCharges() }
  func decideRecurringCharge(_ input: RecurringDecisionInput) async throws {
    try await mock.decideRecurringCharge(input)
  }
  func spending(_ query: SpendingQuery) async throws -> SpendingReport { try await mock.spending(query) }
  func devices() async throws -> [DeviceView] { try await mock.devices() }
  func bankSMSCapture() async throws -> BankSMSCapture {
    let health = try await mock.bankSMSCapture()
    try await enter(.bankSMSCapture)
    return health
  }
  func createDevice(name: String) async throws -> CreatedDevice { try await mock.createDevice(name: name) }
  func revokeDevice(id: String) async throws {
    try await enter(.beforeRevokeDevice)
    try await mock.revokeDevice(id: id)
    try await enter(.revokeDevice)
  }
  func smsSenders() async throws -> [SmsSender] { try await mock.smsSenders() }
  func bindSmsSender(_ input: SmsSenderInput) async throws -> SmsSender { try await mock.bindSmsSender(input) }
  func unbindSmsSender(_ sender: String) async throws { try await mock.unbindSmsSender(sender) }
  func registerPushToken(_ input: PushTokenInput) async throws {
    try await enter(.registerPushToken)
    try await mock.registerPushToken(input)
  }
  func unregisterPushToken(_ token: String, prior: Bool) async throws {
    try await mock.unregisterPushToken(token, prior: prior)
  }
  func imports(limit: Int?) async throws -> ImportStatusView { try await mock.imports(limit: limit) }
  func agents() async throws -> AgentsView { try await mock.agents() }
  func createAgentToken(_ input: CreateAgentTokenInput) async throws -> CreatedSecret<AgentTokenView> {
    try await mock.createAgentToken(input)
  }
  func revokeAgentToken(id: String) async throws { try await mock.revokeAgentToken(id: id) }
  func revokeOAuthGrant(id: String) async throws { try await mock.revokeOAuthGrant(id: id) }
  func audit(limit: Int?, before: Int64?) async throws -> [AuditEntryView] {
    try await mock.audit(limit: limit, before: before)
  }
  func updateAccount(id: String, _ input: UpdateAccountInput) async throws -> AccountSummary {
    try await mock.updateAccount(id: id, input)
  }
  func archiveAccount(id: String) async throws { try await mock.archiveAccount(id: id) }
  func addAlias(accountId: String, _ alias: AccountAliasInput) async throws {
    try await mock.addAlias(accountId: accountId, alias)
  }
  func voidTransaction(id: String, reason: String) async throws { try await mock.voidTransaction(id: id, reason: reason) }
  func dismissQuestion(id: String) async throws { try await mock.dismissQuestion(id: id) }
  func question(id: String) async throws -> QuestionCard {
    try await enter(.question)
    return try await mock.question(id: id)
  }
}

/// Builders for hand-made values (synthetic, docs/bank-formats.md style).
enum Today {
  static func lkr(_ minor: Int64) -> Money { Money(minor: minor, currency: "LKR") }
  static func day(_ iso: String) -> LocalDate { LocalDate(iso)! }

  /// A fresh temporary directory per test (an App Group stand-in), deleted by the caller.
  static func temporaryDirectory() -> URL {
    FileManager.default.temporaryDirectory.appendingPathComponent("nett-today-\(UUID().uuidString)", isDirectory: true)
  }

  /// A UTC calendar for widget date maths that must not depend on the machine's zone.
  static var utc: Calendar {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = TimeZone(identifier: "UTC")!
    return calendar
  }

  static func cycle(
    startsOn: String = "2026-11-26", endsOn: String = "2026-12-25", daysLeft: Int = 22,
    remaining: Int64 = 14_649_300
  ) -> SafeToSpend.Cycle {
    SafeToSpend.Cycle(
      id: "c2000000-0000-4000-8000-000000000001", startsOn: startsOn, endsOn: endsOn, daysLeft: daysLeft,
      income: lkr(25_000_000), savings: nil, reserved: lkr(2_500_000), spentPersonal: lkr(1_000_000),
      spentToday: lkr(0), remaining: lkr(remaining))
  }

  static func safe(
    today: Int64 = 665_877, overBy: Money? = nil, cycle: SafeToSpend.Cycle? = Today.cycle(),
    spendable: Int64 = 20_000_000
  ) -> SafeToSpend {
    SafeToSpend(
      today: lkr(today), overBy: overBy, cycle: cycle, provisional: cycle == nil, spendableBalance: lkr(spendable),
      explanation: "Synthetic explanation.")
  }

  static func bank(
    id: String = "a1000000-0000-4000-8000-000000000001", name: String = "Sample bank", minor: Int64 = 1_000_000,
    verifiedAsOf: String? = "2026-12-01", pending: Int = 0, estimatedSince: String? = nil, known: Bool = true
  ) -> AccountSummary {
    AccountSummary(
      id: id, kind: .bank, name: name, currency: "LKR", bankCode: "combank", numberMasked: "••0001",
      isSpendable: true, balances: [lkr(minor)],
      verification: AccountVerification(
        verifiedAsOf: verifiedAsOf, verifiedBalance: verifiedAsOf.map { _ in lkr(minor) }, pendingCount: pending,
        estimatedSince: estimatedSince, balanceKnown: known))
  }

  static func home(
    safe: SafeToSpend = Today.safe(), accounts: [AccountSummary], holdings: [HoldingView] = [],
    spending: SpendingReport? = nil
  ) -> HomeView {
    HomeView(
      safeToSpend: safe, accounts: accounts, holdings: holdings,
      queue: ReviewQueue(groups: [], singles: [], progress: nil),
      cycleSpending: spending,
      profile: .init(displayName: "Dilan", baseCurrency: "LKR", timeZone: "Asia/Colombo", isDemo: false))
  }
}

/// A Sendable counter for closures the code under test calls (WidgetKit reloads).
final class CallCounter: Sendable {
  private let count = Mutex(0)
  func increment() { count.withLock { $0 += 1 } }
  var value: Int { count.withLock { $0 } }
}
