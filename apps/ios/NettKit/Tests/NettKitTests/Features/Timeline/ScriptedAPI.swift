import Foundation
@testable import NettKit

/// `MockNettAPI` with scripted failures of any error type (the mock itself only fails with
/// `APIError`): `await api.fail("transactions", with: CancellationError())` makes the next
/// `transactions` call throw it. Every other call goes to the mock. One method per `NettAPI`
/// requirement, in the protocol's order.
actor ScriptedAPI: NettAPI {
  let base: MockNettAPI
  private var failures: [String: [any Error]] = [:]
  /// `transactions` from a cancelled task ends in `CancellationError`, as a URLSession request does.
  private var cancelsLikeURLSession = false
  private var holdsNextTransactions = false
  private var held: CheckedContinuation<Void, Never>?
  private var heldWaiter: CheckedContinuation<Void, Never>?

  init(base: MockNettAPI = MockNettAPI()) { self.base = base }

  /// The next call to `method` throws `error` (queued per method).
  func fail(_ method: String, with error: any Error) {
    failures[method, default: []].append(error)
  }

  func cancelLikeURLSession() { cancelsLikeURLSession = true }

  /// The next `transactions` call waits (after its query is sent) until `releaseHeld()`.
  func holdNextTransactions() { holdsNextTransactions = true }

  /// Returns once the held `transactions` call is waiting.
  func held() async {
    if held != nil { return }
    await withCheckedContinuation { heldWaiter = $0 }
  }

  func releaseHeld() {
    held?.resume()
    held = nil
  }

  private func check(_ method: String) throws {
    guard var queue = failures[method], !queue.isEmpty else { return }
    let error = queue.removeFirst()
    failures[method] = queue
    throw error
  }


  func home(queueLimit: Int?) async throws -> HomeView {
    try check("home")
    return try await base.home(queueLimit: queueLimit)
  }

  func me() async throws -> ProfileView {
    try check("me")
    return try await base.me()
  }

  func updateMe(_ patch: ProfilePatch) async throws -> ProfileView {
    try check("updateMe")
    return try await base.updateMe(patch)
  }

  func accounts() async throws -> AccountsView {
    try check("accounts")
    return try await base.accounts()
  }

  func account(id: String) async throws -> AccountDetail {
    try check("account")
    return try await base.account(id: id)
  }

  func createAccount(_ input: CreateAccountInput) async throws -> AccountSummary {
    try check("createAccount")
    return try await base.createAccount(input)
  }

  func institutions() async throws -> [InstitutionView] {
    try check("institutions")
    return try await base.institutions()
  }

  func transactions(_ filter: TransactionFilter) async throws -> Page<TransactionListItem> {
    try check("transactions")
    if holdsNextTransactions {
      holdsNextTransactions = false
      await withCheckedContinuation { continuation in
        held = continuation
        heldWaiter?.resume()
        heldWaiter = nil
      }
    }
    if cancelsLikeURLSession { try Task.checkCancellation() }
    return try await base.transactions(filter)
  }

  func transaction(id: String) async throws -> TransactionDetail {
    try check("transaction")
    return try await base.transaction(id: id)
  }

  func addTransaction(_ input: AddTransactionInput) async throws -> TransactionDetail {
    try check("addTransaction")
    return try await base.addTransaction(input)
  }

  func editTransaction(id: String, _ input: EditTransactionInput) async throws -> TransactionDetail {
    try check("editTransaction")
    return try await base.editTransaction(id: id, input)
  }

  func reviewQueue(limit: Int?) async throws -> ReviewQueue {
    try check("reviewQueue")
    return try await base.reviewQueue(limit: limit)
  }

  func merchantLogos(limit: Int?) async throws -> [String: String] {
    try check("merchantLogos")
    return try await base.merchantLogos(limit: limit)
  }

  func answerQuestion(id: String, _ answer: QuestionAnswer) async throws -> AnswerQuestionResult {
    try check("answerQuestion")
    return try await base.answerQuestion(id: id, answer)
  }

  func answerGroup(_ input: AnswerGroupInput) async throws -> AnswerGroupResult {
    try check("answerGroup")
    return try await base.answerGroup(input)
  }

  func rules() async throws -> [RuleView] {
    try check("rules")
    return try await base.rules()
  }

  func undoRule(id: String) async throws -> UndoRuleResult {
    try check("undoRule")
    return try await base.undoRule(id: id)
  }

  func refilePreview(id: String, categoryId: String) async throws -> RefilePreview {
    try check("refilePreview")
    return try await base.refilePreview(id: id, categoryId: categoryId)
  }

  func refile(id: String, categoryId: String) async throws -> RefileResult {
    try check("refile")
    return try await base.refile(id: id, categoryId: categoryId)
  }
  func workspace() async throws -> WorkspaceView {
    try check("workspace")
    return try await base.workspace()
  }
  func resetWorkspace(_ input: ResetWorkspaceInput) async throws -> ResetWorkspaceResult {
    try check("resetWorkspace")
    return try await base.resetWorkspace(input)
  }
  func accountDeletion() async throws -> AccountDeletionView {
    try check("accountDeletion")
    return try await base.accountDeletion()
  }
  func deleteAccount(_ input: DeleteAccountInput) async throws -> DeleteAccountAnswer {
    try check("deleteAccount")
    return try await base.deleteAccount(input)
  }
  func explainQuestion(id: String, _ input: ExplainInput) async throws -> ExplainResult {
    try check("explainQuestion")
    return try await base.explainQuestion(id: id, input)
  }
  func answerProposal(id: String, _ input: AnswerProposalInput) async throws -> ExplainResult {
    try check("answerProposal")
    return try await base.answerProposal(id: id, input)
  }
  func confirmProposal(id: String, version: Int) async throws -> ConfirmResult {
    try check("confirmProposal")
    return try await base.confirmProposal(id: id, version: version)
  }
  func undoProposal(id: String, version: Int) async throws -> UndoProposalResult {
    try check("undoProposal")
    return try await base.undoProposal(id: id, version: version)
  }
  func rememberProposal(id: String) async throws -> RememberResult {
    try check("rememberProposal")
    return try await base.rememberProposal(id: id)
  }
  func memory() async throws -> [MemoryFact] {
    try check("memory")
    return try await base.memory()
  }
  func updateMemoryFact(id: String, _ patch: MemoryFactPatch) async throws -> MemoryFact {
    try check("updateMemoryFact")
    return try await base.updateMemoryFact(id: id, patch)
  }
  func deleteMemoryFact(id: String) async throws {
    try check("deleteMemoryFact")
    try await base.deleteMemoryFact(id: id)
  }

  func importStatement(_ input: StatementUpload) async throws -> ImportResult {
    try check("importStatement")
    return try await base.importStatement(input)
  }

  func importResult(id: String) async throws -> ImportResult {
    try check("importResult")
    return try await base.importResult(id: id)
  }

  func attachReceipt(_ input: ReceiptUpload) async throws -> AttachReceiptResult {
    try check("attachReceipt")
    return try await base.attachReceipt(input)
  }

  func recordCashCount(_ input: RecordCashCountInput) async throws -> CashCountResult {
    try check("recordCashCount")
    return try await base.recordCashCount(input)
  }

  func people() async throws -> [PersonBalance] {
    try check("people")
    return try await base.people()
  }

  func settlePerson(_ input: SettlePersonInput) async throws -> TransactionDetail {
    try check("settlePerson")
    return try await base.settlePerson(input)
  }

  func plan() async throws -> PlanScreen {
    try check("plan")
    return try await base.plan()
  }

  func setPlan(_ input: SetPlanInput) async throws -> PlanView {
    try check("setPlan")
    return try await base.setPlan(input)
  }

  func recurringCharges() async throws -> RecurringCharges {
    try check("recurringCharges")
    return try await base.recurringCharges()
  }

  func decideRecurringCharge(_ input: RecurringDecisionInput) async throws {
    try check("decideRecurringCharge")
    try await base.decideRecurringCharge(input)
  }

  func spending(_ query: SpendingQuery) async throws -> SpendingReport {
    try check("spending")
    return try await base.spending(query)
  }

  func devices() async throws -> [DeviceView] {
    try check("devices")
    return try await base.devices()
  }

  func bankSMSCapture() async throws -> BankSMSCapture {
    try check("bankSMSCapture")
    return try await base.bankSMSCapture()
  }

  func createDevice(name: String) async throws -> CreatedDevice {
    try check("createDevice")
    return try await base.createDevice(name: name)
  }

  func revokeDevice(id: String) async throws {
    try check("revokeDevice")
    try await base.revokeDevice(id: id)
  }

  func smsSenders() async throws -> [SmsSender] {
    try check("smsSenders")
    return try await base.smsSenders()
  }

  func bindSmsSender(_ input: SmsSenderInput) async throws -> SmsSender {
    try check("bindSmsSender")
    return try await base.bindSmsSender(input)
  }

  func unbindSmsSender(_ sender: String) async throws {
    try check("unbindSmsSender")
    try await base.unbindSmsSender(sender)
  }

  func registerPushToken(_ input: PushTokenInput) async throws {
    try check("registerPushToken")
    try await base.registerPushToken(input)
  }

  func unregisterPushToken(_ token: String, prior: Bool) async throws {
    try check("unregisterPushToken")
    try await base.unregisterPushToken(token, prior: prior)
  }

  func imports(limit: Int?) async throws -> ImportStatusView {
    try check("imports")
    return try await base.imports(limit: limit)
  }

  func agents() async throws -> AgentsView {
    try check("agents")
    return try await base.agents()
  }

  func createAgentToken(_ input: CreateAgentTokenInput) async throws -> CreatedSecret<AgentTokenView> {
    try check("createAgentToken")
    return try await base.createAgentToken(input)
  }

  func revokeAgentToken(id: String) async throws {
    try check("revokeAgentToken")
    try await base.revokeAgentToken(id: id)
  }

  func revokeOAuthGrant(id: String) async throws {
    try check("revokeOAuthGrant")
    try await base.revokeOAuthGrant(id: id)
  }

  func audit(limit: Int?, before: Int64?) async throws -> [AuditEntryView] {
    try check("audit")
    return try await base.audit(limit: limit, before: before)
  }

  func updateAccount(id: String, _ input: UpdateAccountInput) async throws -> AccountSummary {
    try check("updateAccount")
    return try await base.updateAccount(id: id, input)
  }

  func archiveAccount(id: String) async throws {
    try check("archiveAccount")
    try await base.archiveAccount(id: id)
  }

  func addAlias(accountId: String, _ alias: AccountAliasInput) async throws {
    try check("addAlias")
    try await base.addAlias(accountId: accountId, alias)
  }

  func voidTransaction(id: String, reason: String) async throws {
    try check("voidTransaction")
    try await base.voidTransaction(id: id, reason: reason)
  }

  func dismissQuestion(id: String) async throws {
    try check("dismissQuestion")
    try await base.dismissQuestion(id: id)
  }

  func question(id: String) async throws -> QuestionCard {
    try check("question")
    return try await base.question(id: id)
  }
}
