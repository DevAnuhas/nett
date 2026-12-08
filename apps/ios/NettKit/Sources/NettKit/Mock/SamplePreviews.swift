// Synchronous sample values for SwiftUI previews: each is a fresh read of the mock's starting
// state, the same data `MockNettAPI()` serves. Interactive previews use `MockNettAPI.preview()`.

extension SampleData {
  public static var home: HomeView { read { try $0.home(queueLimit: nil) } }
  public static var profile: ProfileView { read { $0.profile } }
  public static var accountsView: AccountsView { read { $0.accountsView() } }
  public static var reviewQueue: ReviewQueue { read { $0.reviewQueue(limit: 50) } }
  /// The first page of the timeline (newest first).
  public static var timeline: Page<TransactionListItem> { read { try $0.transactions(TransactionFilter()) } }
  /// Every transaction with its lines and evidence, newest first.
  public static var transactionDetails: [TransactionDetail] { read { $0.transactions } }
  public static var people: [PersonBalance] { read { $0.people } }
  public static var planScreen: PlanScreen { read { try $0.planScreen() } }
  public static var spending: SpendingReport { read { try $0.spending(SpendingQuery()) } }
  public static var rules: [RuleView] { read { $0.rules } }
  public static var devices: [DeviceView] { read { $0.devices } }
  public static var agents: AgentsView { read { AgentsView(tokens: $0.tokens, grants: $0.grants) } }
  public static var importStatus: ImportStatusView { read { try $0.importStatus(limit: nil) } }
  public static var auditLog: [AuditEntryView] { read { try $0.auditEntries(limit: nil, before: nil) } }

  /// Reads the starting state; the reads above take no input that can fail, so a failure is a bug.
  private static func read<Value>(_ body: (MockState) throws -> Value) -> Value {
    do {
      return try body(MockState.sample())
    } catch {
      preconditionFailure("SampleData preview read failed: \(error)")
    }
  }
}
