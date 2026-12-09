import Foundation

/// The app API client over HTTPS (docs/ios/ARCHITECTURE.md §4, docs/ios/API.md).
///
/// Every call is `baseURL` + `/v1/...` exactly as the server routes it, with
/// `Authorization: Bearer <tokens.validAccessToken()>`, `X-Nett-Client: <client>`,
/// `Accept: application/json` and, with a JSON body, `Content-Type: application/json`.
/// Lists the server wraps (`{ institutions }`, `{ rules }`, …) are unwrapped; 204 answers return
/// nothing. Failures are `APIError`; the caller's own cancellation stays a `CancellationError`.
/// A 401 refreshes the session once and retries once (`perform`, in `LiveNettAPI+Sending.swift`).
///
/// Nothing here logs: not tokens, not bodies, not URLs.
public struct LiveNettAPI: NettAPI {
  public let baseURL: URL
  let transport: any HTTPTransport
  let tokens: any AccessTokenProviding
  /// `X-Nett-Client` value, e.g. `ios/1.0 (1)`.
  let client: String

  public init(baseURL: URL, transport: any HTTPTransport, tokens: any AccessTokenProviding, client: String) {
    self.baseURL = baseURL
    self.transport = transport
    self.tokens = tokens
    self.client = client
  }

  // MARK: Home, profile

  /// Existing clients omit this opt-in and keep the legacy profile contract.
  private static let aiSettingsProfileQuery: Query = {
    var query = Query()
    query.add("capability", "ai-settings-v1")
    return query
  }()

  public func home(queueLimit: Int?) async throws -> HomeView {
    var query = Query()
    query.add("queueLimit", queueLimit)
    return try await send(.get("home", query: query))
  }

  public func me() async throws -> ProfileView {
    try await send(.get("me", query: Self.aiSettingsProfileQuery))
  }

  public func updateMe(_ patch: ProfilePatch) async throws -> ProfileView {
    try await send(try .patch("me", query: Self.aiSettingsProfileQuery, json: patch))
  }

  // MARK: Places

  public func accounts() async throws -> AccountsView {
    try await send(.get("accounts"))
  }

  public func account(id: String) async throws -> AccountDetail {
    try await send(.get("accounts", id))
  }

  public func createAccount(_ input: CreateAccountInput) async throws -> AccountSummary {
    try await send(try .post("accounts", json: input))
  }

  public func updateAccount(id: String, _ input: UpdateAccountInput) async throws -> AccountSummary {
    try await send(try .patch("accounts", id, json: input))
  }

  public func archiveAccount(id: String) async throws {
    try await sendExpectingNoContent(.post("accounts", id, "archive"))
  }

  public func addAlias(accountId: String, _ alias: AccountAliasInput) async throws {
    try await sendExpectingNoContent(try .post("accounts", accountId, "aliases", json: alias))
  }

  public func institutions() async throws -> [InstitutionView] {
    try await send(.get("institutions"), as: InstitutionsBody.self).institutions
  }

  // MARK: Transactions

  public func transactions(_ filter: TransactionFilter) async throws -> Page<TransactionListItem> {
    try await send(.get("transactions", query: Self.query(filter)))
  }

  public func transaction(id: String) async throws -> TransactionDetail {
    try await send(.get("transactions", id))
  }

  public func addTransaction(_ input: AddTransactionInput) async throws -> TransactionDetail {
    try await send(try .post("transactions", json: input))
  }

  public func editTransaction(id: String, _ input: EditTransactionInput) async throws -> TransactionDetail {
    try await send(try .patch("transactions", id, json: input))
  }

  public func voidTransaction(id: String, reason: String) async throws {
    try await sendExpectingNoContent(try .post("transactions", id, "void", json: VoidTransactionInput(reason: reason)))
  }

  public func refilePreview(id: String, categoryId: String) async throws -> RefilePreview {
    var query = Query()
    query.add("categoryId", categoryId)
    return try await send(.get("transactions", id, "refile-preview", query: query))
  }

  public func refile(id: String, categoryId: String) async throws -> RefileResult {
    try await send(try .post("transactions", id, "refile", json: RefileInput(categoryId: categoryId)))
  }

  // MARK: Questions and rules

  public func reviewQueue(limit: Int?) async throws -> ReviewQueue {
    var query = Query()
    query.add("limit", limit)
    return try await send(.get("questions", query: query))
  }

  public func merchantLogos(limit: Int?) async throws -> [String: String] {
    var query = Query()
    query.add("limit", limit)
    return try await send(.get("merchant-logos", query: query), as: MerchantLogosBody.self).logos
  }

  public func question(id: String) async throws -> QuestionCard {
    try await send(.get("questions", id))
  }

  public func answerQuestion(id: String, _ answer: QuestionAnswer) async throws -> AnswerQuestionResult {
    try await send(try .post("questions", id, "answer", json: answer))
  }

  public func dismissQuestion(id: String) async throws {
    try await sendExpectingNoContent(.post("questions", id, "dismiss"))
  }

  public func answerGroup(_ input: AnswerGroupInput) async throws -> AnswerGroupResult {
    try await send(try .post("question-groups", "answer", json: input))
  }

  public func rules() async throws -> [RuleView] {
    try await send(.get("rules"), as: RulesBody.self).rules
  }

  public func undoRule(id: String) async throws -> UndoRuleResult {
    try await send(.post("rules", id, "undo"))
  }

  // MARK: Statements and receipts

  public func imports(limit: Int?) async throws -> ImportStatusView {
    var query = Query()
    query.add("limit", limit)
    return try await send(.get("imports", query: query))
  }

  public func importStatement(_ input: StatementUpload) async throws -> ImportResult {
    try Self.checkUpload(input.contentBase64)
    return try await send(try .post("imports", json: input))
  }

  public func importResult(id: String) async throws -> ImportResult {
    try await send(.get("imports", id))
  }

  public func attachReceipt(_ input: ReceiptUpload) async throws -> AttachReceiptResult {
    try Self.checkUpload(input.contentBase64)
    return try await send(try .post("receipts", json: input))
  }

  // MARK: Cash, people, plan, spending

  public func recordCashCount(_ input: RecordCashCountInput) async throws -> CashCountResult {
    try await send(try .post("cash-counts", json: input))
  }

  public func people() async throws -> [PersonBalance] {
    try await send(.get("people"), as: PeopleBody.self).people
  }

  public func settlePerson(_ input: SettlePersonInput) async throws -> TransactionDetail {
    try await send(try .post("people", "settle", json: input))
  }

  public func plan() async throws -> PlanScreen {
    try await send(.get("plan"))
  }

  public func setPlan(_ input: SetPlanInput) async throws -> PlanView {
    try await send(try .post("plan", json: input))
  }

  public func recurringCharges() async throws -> RecurringCharges {
    try await send(.get("recurring"))
  }

  public func decideRecurringCharge(_ input: RecurringDecisionInput) async throws {
    try await sendExpectingNoContent(try .post("recurring", "decision", json: input))
  }

  public func spending(_ query: SpendingQuery) async throws -> SpendingReport {
    try await send(.get("spending", query: Self.query(query)))
  }

  // MARK: Devices and push

  public func devices() async throws -> [DeviceView] {
    try await send(.get("devices"), as: DevicesBody.self).devices
  }

  public func bankSMSCapture() async throws -> BankSMSCapture {
    try await send(.get("capture"))
  }

  public func createDevice(name: String) async throws -> CreatedDevice {
    try await send(try .post("devices", json: CreateDeviceInput(name: name)))
  }

  public func revokeDevice(id: String) async throws {
    try await sendExpectingNoContent(.delete("devices", id))
  }

  public func smsSenders() async throws -> [SmsSender] {
    try await send(.get("sms-senders"), as: SmsSenderList.self).senders
  }

  public func bindSmsSender(_ input: SmsSenderInput) async throws -> SmsSender {
    try await send(try .post("sms-senders", json: input))
  }

  public func unbindSmsSender(_ sender: String) async throws {
    try await sendExpectingNoContent(.delete("sms-senders", sender))
  }

  public func registerPushToken(_ input: PushTokenInput) async throws {
    try await sendExpectingNoContent(try .post("push-tokens", json: input))
  }

  public func unregisterPushToken(_ token: String, prior: Bool) async throws {
    var query = Query()
    if prior { query.add("prior", true) }
    try await sendExpectingNoContent(.delete("push-tokens", token, query: query))
  }

  // MARK: Agents and audit

  public func agents() async throws -> AgentsView {
    try await send(.get("agents"))
  }

  public func createAgentToken(_ input: CreateAgentTokenInput) async throws -> CreatedSecret<AgentTokenView> {
    try await send(try .post("agent-tokens", json: input))
  }

  public func revokeAgentToken(id: String) async throws {
    try await sendExpectingNoContent(.delete("agent-tokens", id))
  }

  public func revokeOAuthGrant(id: String) async throws {
    try await sendExpectingNoContent(.delete("oauth-grants", id))
  }

  public func audit(limit: Int?, before: Int64?) async throws -> [AuditEntryView] {
    var query = Query()
    query.add("limit", limit)
    query.add("before", before)
    return try await send(.get("audit", query: query), as: AuditBody.self).entries
  }

  // MARK: Start over

  public func workspace() async throws -> WorkspaceView {
    try await send(.get("workspace"))
  }

  public func resetWorkspace(_ input: ResetWorkspaceInput) async throws -> ResetWorkspaceResult {
    try await send(try .post("workspace", "reset", json: input))
  }

  // MARK: Delete account

  /// How long Delete account may stay silent before the app gives up on its answer. The server's
  /// worst case is about 70 s (docs/ios/API.md "Delete account"); the standard 30 s would report a
  /// slow deletion that went through as one with no answer.
  static let deleteAccountTimeout: TimeInterval = 120

  public func accountDeletion() async throws -> AccountDeletionView {
    try await send(.get("account", "deletion"))
  }

  /// A 4xx is a refusal before anything changed and stays an `APIError`; anything else that is not
  /// an answer is `DeleteAccountUnconfirmed`.
  public func deleteAccount(_ input: DeleteAccountInput) async throws -> DeleteAccountAnswer {
    let endpoint = try Endpoint.post("account", "delete", json: input).waiting(Self.deleteAccountTimeout)
    do {
      return try await send(endpoint)
    } catch let error as APIError where DeleteAccountUnconfirmed.covers(error) {
      throw DeleteAccountUnconfirmed(cause: error)
    }
  }

  // MARK: AI questions and memory

  /// How long Explain and Answer wait for their answer: the model's call (about 15 s) inside the
  /// endpoint's own bound (about 20 s), after the sign-in checks and the write count before it
  /// (up to 18 s; docs/ai.md §5.1, docs/ios/ARCHITECTURE.md §4.5). The standard 30 s would cut a
  /// slow answer the server still finishes.
  static let explainTimeout: TimeInterval = 45

  public func explainQuestion(id: String, _ input: ExplainInput) async throws -> ExplainResult {
    try await send(try Endpoint.post("questions", id, "explain", json: input).waiting(Self.explainTimeout))
  }

  public func answerProposal(id: String, _ input: AnswerProposalInput) async throws -> ExplainResult {
    try await send(try Endpoint.post("proposals", id, "answer", json: input).waiting(Self.explainTimeout))
  }

  /// Always sends the version the preview showed (required on the app API): a proposal that moved on
  /// since is refused, never confirmed unseen.
  public func confirmProposal(id: String, version: Int) async throws -> ConfirmResult {
    try await send(try .post("proposals", id, "confirm", json: ProposalVersionInput(version: version)))
  }

  /// `version`: the version that was confirmed (`ConfirmResult.undo.version`).
  public func undoProposal(id: String, version: Int) async throws -> UndoProposalResult {
    try await send(try .post("proposals", id, "undo", json: ProposalVersionInput(version: version)))
  }

  public func rememberProposal(id: String) async throws -> RememberResult {
    try await send(.post("proposals", id, "remember"))
  }

  public func memory() async throws -> [MemoryFact] {
    try await send(.get("memory"), as: MemoryFacts.self).facts
  }

  public func updateMemoryFact(id: String, _ patch: MemoryFactPatch) async throws -> MemoryFact {
    try await send(try .patch("memory", id, json: patch))
  }

  /// 204, also for a fact already deleted (idempotent).
  public func deleteMemoryFact(id: String) async throws {
    try await sendExpectingNoContent(.delete("memory", id))
  }

  // MARK: Explore the demo

  /// The demo's one-time sign-in, asked for while nobody is signed in: the one call that goes out
  /// with no token and is never refreshed (`performSignedOut`).
  public func demoSession() async throws -> DemoSession {
    try Self.decode(DemoSession.self, from: try await performSignedOut(.post("demo", "session")))
  }
}
