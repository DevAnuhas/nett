import Foundation

/// `NettAPI` over `SampleData` for previews, UI work and tests (docs/ios/ARCHITECTURE.md §9).
///
/// Reads come from one in-memory state and writes change it consistently (answer a group: its
/// questions go, a rule appears, Safe to spend moves; undo the rule: they come back). Invalid
/// input fails with the `APIError` the server would send. Add latency to see loading states, and
/// `failNext(with:)` to see error states:
///
/// ```swift
/// let api = MockNettAPI(latency: .milliseconds(400))
/// await api.failNext(with: .offline)
/// ```
public actor MockNettAPI: NettAPI {
  private var state: MockState
  private var latency: Duration
  private var failures: [APIError] = []
  /// Method names in call order (`"home"`, `"answerGroup"`, ...), for tests and view-model checks.
  public private(set) var calls: [String] = []

  /// - Parameters:
  ///   - latency: How long every call takes (zero for tests).
  ///   - now: The mock's clock; dates in the sample data are relative to it.
  public init(latency: Duration = .zero, now: Date = SampleData.now) {
    state = MockState.sample(now: now)
    self.latency = latency
  }

  /// A mock with a short delay, for SwiftUI previews.
  public static func preview() -> MockNettAPI { MockNettAPI(latency: .milliseconds(350)) }

  /// The next call fails with `error` (calls queue up: two `failNext` fail the next two calls).
  public func failNext(with error: APIError) {
    failures.append(error)
  }

  public func setLatency(_ latency: Duration) {
    self.latency = latency
  }

  /// Moves the mock's clock (new writes are stamped with it).
  public func setNow(_ now: Date) {
    state.now = now
  }

  /// Every open question's id, group members too (the queue lists only a group's representative):
  /// for links to any open question in tests and previews.
  public func openQuestionIds() -> [String] {
    state.questions.map(\.card.id)
  }

  /// Makes the profile a demo account (devices and push tokens are then refused, as on the server).
  public func setDemo(_ isDemo: Bool) {
    state.profile.isDemo = isDemo
  }

  /// The server's disclosure policy: its current version (move it on to see an older build) and
  /// whether people from before AI need the notice (with it off, no consent counts as agreed).
  public func setDisclosure(version: String? = nil, existingPeopleNeedNotice: Bool? = nil) {
    if let version { state.disclosureVersion = version }
    if let existingPeopleNeedNotice { state.existingPeopleNeedNotice = existingPeopleNeedNotice }
    state.refreshAIVerdict()
  }

  /// The next deletions past the phrase and the demo answer these, in order (then the account
  /// goes): to see a deletion stop partway, or end unconfirmed.
  public func scriptDeletion(_ answers: [DeleteAccountAnswer]) {
    state.deletionScript = answers
  }

  /// The server's words for a deletion that stopped (account-deletion-words.ts), for previews;
  /// `MockDeleteAccountTests` holds them to the server's file and the recorded fixture.
  public static func stoppedWords(at step: DeleteAccountStop) -> DeleteAccountWords {
    let message =
      switch step {
      case .files:
        "Your phones, agents and alerts are disconnected, and some of your files may already be gone. Your account and your ledger are still here. Try again to finish."
      case .account:
        "Your phones, agents and alerts are disconnected, and your files are deleted. Your account and your ledger are still here. Try again to finish."
      }
    return DeleteAccountWords(title: "Your account isn’t deleted yet", message: message)
  }

  /// The server's words for a deletion it could not confirm, for previews.
  public static let unconfirmedWords = DeleteAccountWords(
    title: "Nett couldn’t confirm your account is deleted",
    message:
      "Your phones, agents and alerts are disconnected, and your files are deleted. Nett asked for your account to be deleted but couldn’t confirm it went through. Try again: if it did, you’ll be signed out."
  )

  // MARK: - NettAPI

  public func home(queueLimit: Int?) async throws -> HomeView {
    try await call("home") { try $0.home(queueLimit: queueLimit) }
  }

  public func me() async throws -> ProfileView {
    try await call("me") { $0.profile }
  }

  public func updateMe(_ patch: ProfilePatch) async throws -> ProfileView {
    try await call("updateMe") { try $0.updateMe(patch) }
  }

  public func accounts() async throws -> AccountsView {
    try await call("accounts") { $0.accountsView() }
  }

  public func account(id: String) async throws -> AccountDetail {
    try await call("account") { try $0.account(id: id) }
  }

  public func createAccount(_ input: CreateAccountInput) async throws -> AccountSummary {
    try await call("createAccount") { try $0.createAccount(input) }
  }

  public func institutions() async throws -> [InstitutionView] {
    try await call("institutions") { _ in SampleData.institutions }
  }

  public func transactions(_ filter: TransactionFilter) async throws -> Page<TransactionListItem> {
    try await call("transactions") { try $0.transactions(filter) }
  }

  public func transaction(id: String) async throws -> TransactionDetail {
    try await call("transaction") { try $0.transaction(id: id) }
  }

  public func addTransaction(_ input: AddTransactionInput) async throws -> TransactionDetail {
    try await call("addTransaction") { try $0.addTransaction(input) }
  }

  public func editTransaction(id: String, _ input: EditTransactionInput) async throws -> TransactionDetail {
    try await call("editTransaction") { try $0.editTransaction(id: id, input) }
  }

  public func refilePreview(id: String, categoryId: String) async throws -> RefilePreview {
    try await call("refilePreview") { try $0.refilePreview(id: id, categoryId: categoryId) }
  }

  public func refile(id: String, categoryId: String) async throws -> RefileResult {
    try await call("refile") { try $0.refile(id: id, categoryId: categoryId) }
  }

  public func reviewQueue(limit: Int?) async throws -> ReviewQueue {
    try await call("reviewQueue") { try $0.reviewQueue(limit: MockState.limit(limit, default: 50, max: 200)) }
  }

  public func merchantLogos(limit: Int?) async throws -> [String: String] {
    try await call("merchantLogos") { _ in [:] }
  }

  public func question(id: String) async throws -> QuestionCard {
    try await call("question") { try $0.question(id: id) }
  }

  public func answerQuestion(id: String, _ answer: QuestionAnswer) async throws -> AnswerQuestionResult {
    try await call("answerQuestion") { try $0.answerQuestion(id: id, answer) }
  }

  public func answerGroup(_ input: AnswerGroupInput) async throws -> AnswerGroupResult {
    try await call("answerGroup") { try $0.answerGroup(input) }
  }

  public func rules() async throws -> [RuleView] {
    try await call("rules") { $0.rules }
  }

  public func undoRule(id: String) async throws -> UndoRuleResult {
    try await call("undoRule") { try $0.undoRule(id: id) }
  }

  public func importStatement(_ input: StatementUpload) async throws -> ImportResult {
    try await call("importStatement") { try $0.importStatement(input) }
  }

  public func importResult(id: String) async throws -> ImportResult {
    try await call("importResult") { try $0.importResult(id: id) }
  }

  public func attachReceipt(_ input: ReceiptUpload) async throws -> AttachReceiptResult {
    try await call("attachReceipt") { try $0.attachReceipt(input) }
  }

  public func recordCashCount(_ input: RecordCashCountInput) async throws -> CashCountResult {
    try await call("recordCashCount") { try $0.recordCashCount(input) }
  }

  public func people() async throws -> [PersonBalance] {
    try await call("people") { $0.people }
  }

  public func settlePerson(_ input: SettlePersonInput) async throws -> TransactionDetail {
    try await call("settlePerson") { try $0.settlePerson(input) }
  }

  public func plan() async throws -> PlanScreen {
    try await call("plan") { try $0.planScreen() }
  }

  public func setPlan(_ input: SetPlanInput) async throws -> PlanView {
    try await call("setPlan") { try $0.setPlan(input) }
  }

  public func recurringCharges() async throws -> RecurringCharges {
    try await call("recurringCharges") { _ in RecurringCharges(suggestions: [], confirmed: []) }
  }

  public func decideRecurringCharge(_ input: RecurringDecisionInput) async throws {
    try await call("decideRecurringCharge") { _ in
      throw APIError.conflict("The charges changed. Review the latest evidence.")
    }
  }

  public func spending(_ query: SpendingQuery) async throws -> SpendingReport {
    try await call("spending") { try $0.spending(query) }
  }

  public func devices() async throws -> [DeviceView] {
    try await call("devices") { $0.devices }
  }

  public func bankSMSCapture() async throws -> BankSMSCapture {
    try await call("bankSMSCapture") { state in
      let devices = state.devices.map { device in
        let captured = device.smsCount > 0 ? device.lastUsedAt : nil
        let status: CaptureDeviceStatus =
          if device.revokedAt != nil { .revoked } else if captured != nil { .received } else { .awaitingFirstCapture }
        return CaptureDeviceHealth(id: device.id, name: device.name, status: status, lastCaptureAt: captured)
      }
      return BankSMSCapture(devices: devices, lastCaptureAt: devices.compactMap(\.lastCaptureAt).max())
    }
  }

  public func createDevice(name: String) async throws -> CreatedDevice {
    try await call("createDevice") { try $0.createDevice(name: name) }
  }

  public func revokeDevice(id: String) async throws {
    try await call("revokeDevice") { try $0.revokeDevice(id: id) }
  }

  public func smsSenders() async throws -> [SmsSender] {
    try await call("smsSenders") { $0.smsSenders }
  }

  public func bindSmsSender(_ input: SmsSenderInput) async throws -> SmsSender {
    try await call("bindSmsSender") { try $0.bindSmsSender(input) }
  }

  public func unbindSmsSender(_ sender: String) async throws {
    try await call("unbindSmsSender") { try $0.unbindSmsSender(sender) }
  }

  public func registerPushToken(_ input: PushTokenInput) async throws {
    try await call("registerPushToken") { try $0.registerPushToken(input) }
  }

  public func unregisterPushToken(_ token: String, prior _: Bool) async throws {
    try await call("unregisterPushToken") { $0.unregisterPushToken(token) }
  }

  public func imports(limit: Int?) async throws -> ImportStatusView {
    try await call("imports") { try $0.importStatus(limit: limit) }
  }

  public func agents() async throws -> AgentsView {
    try await call("agents") { AgentsView(tokens: $0.tokens, grants: $0.grants) }
  }

  public func createAgentToken(_ input: CreateAgentTokenInput) async throws -> CreatedSecret<AgentTokenView> {
    try await call("createAgentToken") { try $0.createAgentToken(input) }
  }

  public func revokeAgentToken(id: String) async throws {
    try await call("revokeAgentToken") { try $0.revokeAgentToken(id: id) }
  }

  public func revokeOAuthGrant(id: String) async throws {
    try await call("revokeOAuthGrant") { try $0.revokeOAuthGrant(id: id) }
  }

  public func audit(limit: Int?, before: Int64?) async throws -> [AuditEntryView] {
    try await call("audit") { try $0.auditEntries(limit: limit, before: before) }
  }

  public func updateAccount(id: String, _ input: UpdateAccountInput) async throws -> AccountSummary {
    try await call("updateAccount") { try $0.updateAccount(id: id, input) }
  }

  public func archiveAccount(id: String) async throws {
    try await call("archiveAccount") { try $0.archiveAccount(id: id) }
  }

  public func addAlias(accountId: String, _ alias: AccountAliasInput) async throws {
    try await call("addAlias") { try $0.addAlias(accountId: accountId, alias) }
  }

  public func voidTransaction(id: String, reason: String) async throws {
    try await call("voidTransaction") { try $0.voidTransaction(id: id, reason: reason) }
  }

  public func dismissQuestion(id: String) async throws {
    try await call("dismissQuestion") { try $0.dismissQuestion(id: id) }
  }

  public func workspace() async throws -> WorkspaceView {
    try await call("workspace") { $0.workspace() }
  }

  public func resetWorkspace(_ input: ResetWorkspaceInput) async throws -> ResetWorkspaceResult {
    try await call("resetWorkspace") { try $0.resetWorkspace(input) }
  }

  public func accountDeletion() async throws -> AccountDeletionView {
    try await call("accountDeletion") { $0.accountDeletion() }
  }

  public func deleteAccount(_ input: DeleteAccountInput) async throws -> DeleteAccountAnswer {
    try await call("deleteAccount") { try $0.deleteAccount(input) }
  }

  // MARK: - AI questions and memory

  /// Explain and Answer refuse with `ai_unavailable` for `reason` (nil: the AI answers again).
  public func setAIUnavailable(_ reason: AIUnavailableReason?) {
    state.aiUnavailable = reason
  }

  /// The server's pre-selection on a question: its provenance and the option it puts first.
  public func suggest(questionId: String, provenance: QuestionProvenance, optionId: String?) throws {
    try state.suggest(questionId: questionId, provenance: provenance, optionId: optionId)
  }

  /// A remembered split on a question, ready to confirm (a fact in memory, a proposal on the card).
  @discardableResult
  public func rememberSplit(forQuestion id: String, version: Int = 1) throws -> RememberedSplitProposal {
    try state.rememberSplit(forQuestion: id, version: version)
  }

  /// How the next Explains answer: a follow-up first, or nothing understood (nil: a split at once).
  public func scriptExplain(_ script: MockExplainScript?) {
    state.explainScript = script
  }

  public func explainQuestion(id: String, _ input: ExplainInput) async throws -> ExplainResult {
    try await call("explainQuestion") { try $0.explainQuestion(id: id, input) }
  }

  public func answerProposal(id: String, _ input: AnswerProposalInput) async throws -> ExplainResult {
    try await call("answerProposal") { try $0.answerProposal(id: id, input) }
  }

  public func confirmProposal(id: String, version: Int) async throws -> ConfirmResult {
    try await call("confirmProposal") { try $0.confirmProposal(id: id, version: version) }
  }

  public func undoProposal(id: String, version: Int) async throws -> UndoProposalResult {
    try await call("undoProposal") { try $0.undoProposal(id: id, version: version) }
  }

  public func rememberProposal(id: String) async throws -> RememberResult {
    try await call("rememberProposal") { try $0.rememberProposal(id: id) }
  }

  /// Puts facts in memory, newest first (tests and previews), as if Remember had saved them.
  public func seedMemory(_ facts: [MemoryFact]) {
    state.memoryFacts = facts
  }

  public func memory() async throws -> [MemoryFact] {
    try await call("memory") { $0.memoryFacts }
  }

  public func updateMemoryFact(id: String, _ patch: MemoryFactPatch) async throws -> MemoryFact {
    try await call("updateMemoryFact") { try $0.updateMemoryFact(id: id, patch) }
  }

  public func deleteMemoryFact(id: String) async throws {
    try await call("deleteMemoryFact") { $0.deleteMemoryFact(id: id) }
  }

  // MARK: - Plumbing

  /// Logs the call, waits the latency, throws an injected failure, then runs `body` on the state.
  /// A write that fails leaves the state as it was (it runs on a copy that is kept only on success).
  /// The state's methods throw `APIError` only; anything else would be a mock bug, reported as
  /// `.server`.
  private func call<Result: Sendable>(
    _ name: String, _ body: (inout MockState) throws -> Result
  ) async throws(APIError) -> Result {
    calls.append(name)
    if latency > .zero {
      do { try await Task.sleep(for: latency) } catch { throw .offline }
    }
    if !failures.isEmpty { throw failures.removeFirst() }
    // The account is gone, and every session with it (D-090).
    if state.isAccountDeleted { throw .unauthorized }
    var copy = state
    do {
      let result = try body(&copy)
      state = copy
      return result
    } catch let error as APIError {
      throw error
    } catch {
      throw .server("Mock failure: \(error)")
    }
  }
}
