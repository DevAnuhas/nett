import Foundation

/// "Session over": `LiveNettAPI` refreshes once and retries once on a 401, so an
/// `APIError.unauthorized` that still reaches the app means the session cannot be saved. Left
/// alone, `SessionManager` would keep the dead session and every later call would refresh again.
/// So the guard signs this phone out locally and the shell shows sign-in with `endedMessage`.
///
/// Local only: the device token stays (ingest has its own token, which the server has not refused;
/// a later sign-in by the same person reuses it), the widget snapshot goes (its numbers belong to
/// the session that ended). A 401 that arrives after someone else signed in is ignored.
@MainActor
public final class SessionGuard {
  public static let endedMessage = "Your session ended. Sign in again."

  private let sessions: SessionManager
  private let snapshots: WidgetSnapshotWriter
  private var isEnding = false
  /// The shell's reaction (the gate shows sign-in with the message). Set once at launch.
  public var onEnded: (@MainActor () -> Void)?

  /// `snapshots` is the app's writer (`WidgetSnapshotWriter.app(services)`).
  public init(sessions: SessionManager, snapshots: WidgetSnapshotWriter) {
    self.sessions = sessions
    self.snapshots = snapshots
  }

  /// Pure: only a refused session ends it. Cancellation, offline, a 403 never do.
  public nonisolated static func endsSession(_ error: any Error) -> Bool {
    (error as? APIError) == .unauthorized
  }

  /// Looks at an error a call made under `startedAs` (the sign-in that began it). True when
  /// it ended the session.
  @discardableResult
  public func check(_ error: any Error, startedAs: SessionIdentity?) async -> Bool {
    guard Self.endsSession(error), !isEnding, let startedAs else { return false }
    isEnding = true
    defer { isEnding = false }
    let snapshots = snapshots
    guard await sessions.signOutLocally(ifCurrent: startedAs, clear: { try? snapshots.delete() }),
      await sessions.hasEnded(startedAs)
    else { return false }
    onEnded?()
    return true
  }
}

/// `NettAPI` with the guard in front: every call notes who was signed in when it began, and a
/// refused session reaching the app ends it (`SessionGuard`). Everything else passes through
/// untouched, errors included (cancellation stays a `CancellationError`).
public struct GuardedNettAPI: NettAPI {
  private let base: any NettAPI
  private let sessions: SessionManager
  private let sessionGuard: SessionGuard

  public init(base: any NettAPI, sessions: SessionManager, guard sessionGuard: SessionGuard) {
    self.base = base
    self.sessions = sessions
    self.sessionGuard = sessionGuard
  }

  private func guarded<T: Sendable>(_ call: () async throws -> T) async throws -> T {
    let startedAs: SessionIdentity?
    if let expected = SessionIdentity.required { startedAs = expected } else { startedAs = await sessions.identity }
    do {
      return try await SessionIdentity.$required.withValue(startedAs) { try await call() }
    } catch {
      if SessionGuard.endsSession(error) { await sessionGuard.check(error, startedAs: startedAs) }
      throw error
    }
  }

  public func home(queueLimit: Int?) async throws -> HomeView {
    try await guarded { try await base.home(queueLimit: queueLimit) }
  }
  public func me() async throws -> ProfileView { try await guarded { try await base.me() } }
  public func updateMe(_ patch: ProfilePatch) async throws -> ProfileView {
    try await guarded { try await base.updateMe(patch) }
  }
  public func accounts() async throws -> AccountsView { try await guarded { try await base.accounts() } }
  public func account(id: String) async throws -> AccountDetail { try await guarded { try await base.account(id: id) } }
  public func createAccount(_ input: CreateAccountInput) async throws -> AccountSummary {
    try await guarded { try await base.createAccount(input) }
  }
  public func institutions() async throws -> [InstitutionView] { try await guarded { try await base.institutions() } }
  public func transactions(_ filter: TransactionFilter) async throws -> Page<TransactionListItem> {
    try await guarded { try await base.transactions(filter) }
  }
  public func transaction(id: String) async throws -> TransactionDetail {
    try await guarded { try await base.transaction(id: id) }
  }
  public func addTransaction(_ input: AddTransactionInput) async throws -> TransactionDetail {
    try await guarded { try await base.addTransaction(input) }
  }
  public func editTransaction(id: String, _ input: EditTransactionInput) async throws -> TransactionDetail {
    try await guarded { try await base.editTransaction(id: id, input) }
  }
  public func reviewQueue(limit: Int?) async throws -> ReviewQueue {
    try await guarded { try await base.reviewQueue(limit: limit) }
  }
  public func merchantLogos(limit: Int?) async throws -> [String: String] {
    try await guarded { try await base.merchantLogos(limit: limit) }
  }
  public func answerQuestion(id: String, _ answer: QuestionAnswer) async throws -> AnswerQuestionResult {
    try await guarded { try await base.answerQuestion(id: id, answer) }
  }
  public func answerGroup(_ input: AnswerGroupInput) async throws -> AnswerGroupResult {
    try await guarded { try await base.answerGroup(input) }
  }
  public func rules() async throws -> [RuleView] { try await guarded { try await base.rules() } }
  public func undoRule(id: String) async throws -> UndoRuleResult { try await guarded { try await base.undoRule(id: id) } }
  public func refilePreview(id: String, categoryId: String) async throws -> RefilePreview {
    try await guarded { try await base.refilePreview(id: id, categoryId: categoryId) }
  }
  public func refile(id: String, categoryId: String) async throws -> RefileResult {
    try await guarded { try await base.refile(id: id, categoryId: categoryId) }
  }
  public func workspace() async throws -> WorkspaceView { try await guarded { try await base.workspace() } }
  public func resetWorkspace(_ input: ResetWorkspaceInput) async throws -> ResetWorkspaceResult {
    try await guarded { try await base.resetWorkspace(input) }
  }
  public func accountDeletion() async throws -> AccountDeletionView {
    try await guarded { try await base.accountDeletion() }
  }
  public func explainQuestion(id: String, _ input: ExplainInput) async throws -> ExplainResult {
    try await guarded { try await base.explainQuestion(id: id, input) }
  }
  public func answerProposal(id: String, _ input: AnswerProposalInput) async throws -> ExplainResult {
    try await guarded { try await base.answerProposal(id: id, input) }
  }
  public func confirmProposal(id: String, version: Int) async throws -> ConfirmResult {
    try await guarded { try await base.confirmProposal(id: id, version: version) }
  }
  public func undoProposal(id: String, version: Int) async throws -> UndoProposalResult {
    try await guarded { try await base.undoProposal(id: id, version: version) }
  }
  public func rememberProposal(id: String) async throws -> RememberResult {
    try await guarded { try await base.rememberProposal(id: id) }
  }
  public func memory() async throws -> [MemoryFact] { try await guarded { try await base.memory() } }
  public func updateMemoryFact(id: String, _ patch: MemoryFactPatch) async throws -> MemoryFact {
    try await guarded { try await base.updateMemoryFact(id: id, patch) }
  }
  public func deleteMemoryFact(id: String) async throws { try await guarded { try await base.deleteMemoryFact(id: id) } }
  /// Not guarded. A 401 here is not the usual "session ended": a retry after an answer lost on its
  /// way back finds every session ended with the account. The caller signs out locally with words
  /// for that (`AppGateModel.accountMayBeDeleted`), never through the guard's `/logout`
  /// (docs/ios/API.md "Delete account").
  public func deleteAccount(_ input: DeleteAccountInput) async throws -> DeleteAccountAnswer {
    try await base.deleteAccount(input)
  }
  public func importStatement(_ input: StatementUpload) async throws -> ImportResult {
    try await guarded { try await base.importStatement(input) }
  }
  public func importResult(id: String) async throws -> ImportResult {
    try await guarded { try await base.importResult(id: id) }
  }
  public func attachReceipt(_ input: ReceiptUpload) async throws -> AttachReceiptResult {
    try await guarded { try await base.attachReceipt(input) }
  }
  public func recordCashCount(_ input: RecordCashCountInput) async throws -> CashCountResult {
    try await guarded { try await base.recordCashCount(input) }
  }
  public func people() async throws -> [PersonBalance] { try await guarded { try await base.people() } }
  public func settlePerson(_ input: SettlePersonInput) async throws -> TransactionDetail {
    try await guarded { try await base.settlePerson(input) }
  }
  public func plan() async throws -> PlanScreen { try await guarded { try await base.plan() } }
  public func setPlan(_ input: SetPlanInput) async throws -> PlanView { try await guarded { try await base.setPlan(input) } }
  public func recurringCharges() async throws -> RecurringCharges {
    try await guarded { try await base.recurringCharges() }
  }
  public func decideRecurringCharge(_ input: RecurringDecisionInput) async throws {
    try await guarded { try await base.decideRecurringCharge(input) }
  }
  public func spending(_ query: SpendingQuery) async throws -> SpendingReport {
    try await guarded { try await base.spending(query) }
  }
  public func devices() async throws -> [DeviceView] { try await guarded { try await base.devices() } }
  public func bankSMSCapture() async throws -> BankSMSCapture {
    try await guarded { try await base.bankSMSCapture() }
  }
  public func createDevice(name: String) async throws -> CreatedDevice {
    try await guarded { try await base.createDevice(name: name) }
  }
  public func revokeDevice(id: String) async throws { try await guarded { try await base.revokeDevice(id: id) } }
  public func smsSenders() async throws -> [SmsSender] { try await guarded { try await base.smsSenders() } }
  public func bindSmsSender(_ input: SmsSenderInput) async throws -> SmsSender {
    try await guarded { try await base.bindSmsSender(input) }
  }
  public func unbindSmsSender(_ sender: String) async throws {
    try await guarded { try await base.unbindSmsSender(sender) }
  }
  public func registerPushToken(_ input: PushTokenInput) async throws {
    try await guarded { try await base.registerPushToken(input) }
  }
  public func unregisterPushToken(_ token: String, prior: Bool) async throws {
    try await guarded { try await base.unregisterPushToken(token, prior: prior) }
  }
  public func imports(limit: Int?) async throws -> ImportStatusView { try await guarded { try await base.imports(limit: limit) } }
  public func agents() async throws -> AgentsView { try await guarded { try await base.agents() } }
  public func createAgentToken(_ input: CreateAgentTokenInput) async throws -> CreatedSecret<AgentTokenView> {
    try await guarded { try await base.createAgentToken(input) }
  }
  public func revokeAgentToken(id: String) async throws { try await guarded { try await base.revokeAgentToken(id: id) } }
  public func revokeOAuthGrant(id: String) async throws { try await guarded { try await base.revokeOAuthGrant(id: id) } }
  public func audit(limit: Int?, before: Int64?) async throws -> [AuditEntryView] {
    try await guarded { try await base.audit(limit: limit, before: before) }
  }
  public func updateAccount(id: String, _ input: UpdateAccountInput) async throws -> AccountSummary {
    try await guarded { try await base.updateAccount(id: id, input) }
  }
  public func archiveAccount(id: String) async throws { try await guarded { try await base.archiveAccount(id: id) } }
  public func addAlias(accountId: String, _ alias: AccountAliasInput) async throws {
    try await guarded { try await base.addAlias(accountId: accountId, alias) }
  }
  public func voidTransaction(id: String, reason: String) async throws {
    try await guarded { try await base.voidTransaction(id: id, reason: reason) }
  }
  public func dismissQuestion(id: String) async throws { try await guarded { try await base.dismissQuestion(id: id) } }
  public func question(id: String) async throws -> QuestionCard { try await guarded { try await base.question(id: id) } }
}

extension AppServices {
  /// The same services with the API behind a `SessionGuard` (the shell's composition: every screen
  /// that reads `services.api` is guarded). The registrar keeps the unguarded API: device setup in
  /// the background never signs anyone out on its own.
  public func guarded(by sessionGuard: SessionGuard) -> AppServices {
    AppServices(
      config: config, api: GuardedNettAPI(base: api, sessions: sessions, guard: sessionGuard), sessions: sessions,
      goTrue: goTrue, signIn: signIn, pendingSignIn: pendingSignIn, ingest: ingest, deviceStore: deviceStore,
      registrar: registrar, appGroupURL: appGroupURL)
  }
}
