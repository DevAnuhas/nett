import Foundation

/// The nett app API (`/functions/v1/app/v1/...`, docs/ios/ARCHITECTURE.md §4.2), pinned in §9.
///
/// `LiveNettAPI` talks to the server; `MockNettAPI` serves `SampleData` for previews, UI work and
/// tests. Every method throws `APIError`. Methods that return nothing map to `204` responses.
public protocol NettAPI: Sendable {
  func home(queueLimit: Int?) async throws -> HomeView
  func me() async throws -> ProfileView
  func updateMe(_ patch: ProfilePatch) async throws -> ProfileView
  func accounts() async throws -> AccountsView
  func account(id: String) async throws -> AccountDetail
  func createAccount(_ input: CreateAccountInput) async throws -> AccountSummary
  func institutions() async throws -> [InstitutionView]
  func transactions(_ filter: TransactionFilter) async throws -> Page<TransactionListItem>
  func transaction(id: String) async throws -> TransactionDetail
  func addTransaction(_ input: AddTransactionInput) async throws -> TransactionDetail
  func editTransaction(id: String, _ input: EditTransactionInput) async throws -> TransactionDetail
  func reviewQueue(limit: Int?) async throws -> ReviewQueue
  /// Published asset IDs keyed by the original stored merchant name from the review queue.
  func merchantLogos(limit: Int?) async throws -> [String: String]
  func answerQuestion(id: String, _ answer: QuestionAnswer) async throws -> AnswerQuestionResult
  func answerGroup(_ input: AnswerGroupInput) async throws -> AnswerGroupResult
  func rules() async throws -> [RuleView]
  func undoRule(id: String) async throws -> UndoRuleResult
  func importStatement(_ input: StatementUpload) async throws -> ImportResult
  func importResult(id: String) async throws -> ImportResult
  func attachReceipt(_ input: ReceiptUpload) async throws -> AttachReceiptResult
  func recordCashCount(_ input: RecordCashCountInput) async throws -> CashCountResult
  func people() async throws -> [PersonBalance]
  func settlePerson(_ input: SettlePersonInput) async throws -> TransactionDetail
  func plan() async throws -> PlanScreen
  func setPlan(_ input: SetPlanInput) async throws -> PlanView
  func recurringCharges() async throws -> RecurringCharges
  func decideRecurringCharge(_ input: RecurringDecisionInput) async throws
  func spending(_ query: SpendingQuery) async throws -> SpendingReport
  func devices() async throws -> [DeviceView]
  func bankSMSCapture() async throws -> BankSMSCapture
  func createDevice(name: String) async throws -> CreatedDevice
  func revokeDevice(id: String) async throws
  /// The bank SMS senders bound to the person's accounts.
  func smsSenders() async throws -> [SmsSender]
  /// Binds a sender to an account; the answer is the sender as the server normalised it.
  func bindSmsSender(_ input: SmsSenderInput) async throws -> SmsSender
  /// Unbinds a sender (in its normalised form, as `smsSenders` lists it).
  func unbindSmsSender(_ sender: String) async throws
  func registerPushToken(_ input: PushTokenInput) async throws
  /// A recovered removal uses `prior` to leave this sign-in's own binding intact.
  func unregisterPushToken(_ token: String, prior: Bool) async throws
  // Full parity additions (owner, 4 Dec)
  func imports(limit: Int?) async throws -> ImportStatusView
  func agents() async throws -> AgentsView
  func createAgentToken(_ input: CreateAgentTokenInput) async throws -> CreatedSecret<AgentTokenView>
  func revokeAgentToken(id: String) async throws
  func revokeOAuthGrant(id: String) async throws
  func audit(limit: Int?, before: Int64?) async throws -> [AuditEntryView]
  func updateAccount(id: String, _ input: UpdateAccountInput) async throws -> AccountSummary
  func archiveAccount(id: String) async throws
  func addAlias(accountId: String, _ alias: AccountAliasInput) async throws
  func voidTransaction(id: String, reason: String) async throws
  func dismissQuestion(id: String) async throws
  // Follow-up (app-api f469569): one open question by id, for `?q=` links to any group member.
  // A closed, missing or someone else's question is `.notFound` (B-008).
  func question(id: String) async throws -> QuestionCard
  // Change category saves a rule (owner, 4 Dec): what it would do, then do it.
  func refilePreview(id: String, categoryId: String) async throws -> RefilePreview
  func refile(id: String, categoryId: String) async throws -> RefileResult
  // Start over natively (owner, D9): what it deletes and keeps, then the web's reset.
  func workspace() async throws -> WorkspaceView
  func resetWorkspace(_ input: ResetWorkspaceInput) async throws -> ResetWorkspaceResult
  // Delete account natively (D-107): what it removes, then the web's deletion.
  func accountDeletion() async throws -> AccountDeletionView
  func deleteAccount(_ input: DeleteAccountInput) async throws -> DeleteAccountAnswer
  // AI questions and memory (docs/ai.md §10, D-117). The routes come with the web side's phase B;
  // nothing in the app calls these yet.
  func explainQuestion(id: String, _ input: ExplainInput) async throws -> ExplainResult
  func answerProposal(id: String, _ input: AnswerProposalInput) async throws -> ExplainResult
  func confirmProposal(id: String, version: Int) async throws -> ConfirmResult
  func undoProposal(id: String, version: Int) async throws -> UndoProposalResult
  func rememberProposal(id: String) async throws -> RememberResult
  func memory() async throws -> [MemoryFact]
  func updateMemoryFact(id: String, _ patch: MemoryFactPatch) async throws -> MemoryFact
  func deleteMemoryFact(id: String) async throws
}

public extension NettAPI {
  func unregisterPushToken(_ token: String) async throws {
    try await unregisterPushToken(token, prior: false)
  }
}
