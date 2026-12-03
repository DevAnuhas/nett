import Foundation

/// The app API client over HTTPS (docs/ios/ARCHITECTURE.md §4). SKELETON: every call throws until
/// the live-api builder implements it (requests, query encoding, envelope unwrapping, error
/// mapping, one refresh-and-retry on 401). The initializer and conformance are pinned so the app can
/// compose it today (`AppServices.live`).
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

  public func home(queueLimit: Int?) async throws -> HomeView {
    throw APIError.server("LiveNettAPI.home is not built yet")
  }

  public func me() async throws -> ProfileView {
    throw APIError.server("LiveNettAPI.me is not built yet")
  }

  public func updateMe(_ patch: ProfilePatch) async throws -> ProfileView {
    throw APIError.server("LiveNettAPI.updateMe is not built yet")
  }

  public func accounts() async throws -> AccountsView {
    throw APIError.server("LiveNettAPI.accounts is not built yet")
  }

  public func account(id: String) async throws -> AccountDetail {
    throw APIError.server("LiveNettAPI.account is not built yet")
  }

  public func createAccount(_ input: CreateAccountInput) async throws -> AccountSummary {
    throw APIError.server("LiveNettAPI.createAccount is not built yet")
  }

  public func institutions() async throws -> [InstitutionView] {
    throw APIError.server("LiveNettAPI.institutions is not built yet")
  }

  public func transactions(_ filter: TransactionFilter) async throws -> Page<TransactionListItem> {
    throw APIError.server("LiveNettAPI.transactions is not built yet")
  }

  public func transaction(id: String) async throws -> TransactionDetail {
    throw APIError.server("LiveNettAPI.transaction is not built yet")
  }

  public func addTransaction(_ input: AddTransactionInput) async throws -> TransactionDetail {
    throw APIError.server("LiveNettAPI.addTransaction is not built yet")
  }

  public func editTransaction(id: String, _ input: EditTransactionInput) async throws -> TransactionDetail {
    throw APIError.server("LiveNettAPI.editTransaction is not built yet")
  }

  public func reviewQueue(limit: Int?) async throws -> ReviewQueue {
    throw APIError.server("LiveNettAPI.reviewQueue is not built yet")
  }

  public func answerQuestion(id: String, _ answer: QuestionAnswer) async throws -> AnswerQuestionResult {
    throw APIError.server("LiveNettAPI.answerQuestion is not built yet")
  }

  public func answerGroup(_ input: AnswerGroupInput) async throws -> AnswerGroupResult {
    throw APIError.server("LiveNettAPI.answerGroup is not built yet")
  }

  public func rules() async throws -> [RuleView] {
    throw APIError.server("LiveNettAPI.rules is not built yet")
  }

  public func undoRule(id: String) async throws -> UndoRuleResult {
    throw APIError.server("LiveNettAPI.undoRule is not built yet")
  }

  public func importStatement(_ input: StatementUpload) async throws -> ImportResult {
    throw APIError.server("LiveNettAPI.importStatement is not built yet")
  }

  public func importResult(id: String) async throws -> ImportResult {
    throw APIError.server("LiveNettAPI.importResult is not built yet")
  }

  public func attachReceipt(_ input: ReceiptUpload) async throws -> AttachReceiptResult {
    throw APIError.server("LiveNettAPI.attachReceipt is not built yet")
  }

  public func recordCashCount(_ input: RecordCashCountInput) async throws -> CashCountResult {
    throw APIError.server("LiveNettAPI.recordCashCount is not built yet")
  }

  public func people() async throws -> [PersonBalance] {
    throw APIError.server("LiveNettAPI.people is not built yet")
  }

  public func settlePerson(_ input: SettlePersonInput) async throws -> TransactionDetail {
    throw APIError.server("LiveNettAPI.settlePerson is not built yet")
  }

  public func plan() async throws -> PlanScreen {
    throw APIError.server("LiveNettAPI.plan is not built yet")
  }

  public func setPlan(_ input: SetPlanInput) async throws -> PlanView {
    throw APIError.server("LiveNettAPI.setPlan is not built yet")
  }

  public func spending(_ query: SpendingQuery) async throws -> SpendingReport {
    throw APIError.server("LiveNettAPI.spending is not built yet")
  }

  public func devices() async throws -> [DeviceView] {
    throw APIError.server("LiveNettAPI.devices is not built yet")
  }

  public func createDevice(name: String) async throws -> CreatedDevice {
    throw APIError.server("LiveNettAPI.createDevice is not built yet")
  }

  public func revokeDevice(id: String) async throws {
    throw APIError.server("LiveNettAPI.revokeDevice is not built yet")
  }

  public func registerPushToken(_ input: PushTokenInput) async throws {
    throw APIError.server("LiveNettAPI.registerPushToken is not built yet")
  }

  public func unregisterPushToken(_ token: String) async throws {
    throw APIError.server("LiveNettAPI.unregisterPushToken is not built yet")
  }

  public func imports(limit: Int?) async throws -> ImportStatusView {
    throw APIError.server("LiveNettAPI.imports is not built yet")
  }

  public func agents() async throws -> AgentsView {
    throw APIError.server("LiveNettAPI.agents is not built yet")
  }

  public func createAgentToken(_ input: CreateAgentTokenInput) async throws -> CreatedSecret<AgentTokenView> {
    throw APIError.server("LiveNettAPI.createAgentToken is not built yet")
  }

  public func revokeAgentToken(id: String) async throws {
    throw APIError.server("LiveNettAPI.revokeAgentToken is not built yet")
  }

  public func revokeOAuthGrant(id: String) async throws {
    throw APIError.server("LiveNettAPI.revokeOAuthGrant is not built yet")
  }

  public func audit(limit: Int?, before: Int?) async throws -> [AuditEntryView] {
    throw APIError.server("LiveNettAPI.audit is not built yet")
  }

  public func updateAccount(id: String, _ input: UpdateAccountInput) async throws -> AccountSummary {
    throw APIError.server("LiveNettAPI.updateAccount is not built yet")
  }

  public func archiveAccount(id: String) async throws {
    throw APIError.server("LiveNettAPI.archiveAccount is not built yet")
  }

  public func addAlias(accountId: String, _ alias: AccountAliasInput) async throws {
    throw APIError.server("LiveNettAPI.addAlias is not built yet")
  }

  public func voidTransaction(id: String, reason: String) async throws {
    throw APIError.server("LiveNettAPI.voidTransaction is not built yet")
  }

  public func dismissQuestion(id: String) async throws {
    throw APIError.server("LiveNettAPI.dismissQuestion is not built yet")
  }

}
