import Foundation

// Start over and the first day Nett counts, as the server answers them
// (packages/app-api/src/workspace.ts over workspace.resetWorkspace): the web's lists, the typed
// phrase with the web's rule, the demo refused, today or earlier in the owner's zone.

extension MockState {
  /// The server's Deletes lines (`workspace.startOverList('wiped')`), in its order, each with sample
  /// words for what it holds as the server writes them (workspace.startOverCountText), for
  /// previews: the mock does not count. Nil: nothing to count. One list, so a renamed line keeps its
  /// sample.
  static let startOverDeleteLines: [(label: String, sample: String?)] = [
    ("Your accounts, categories and people", "4 accounts, 2 people"),
    ("Every transaction", "38 transactions"),
    ("Statements and SMS sent to Nett, with their files and photos", "2 statements, 24 texts, 1 photo"),
    ("Questions and rules", "6 questions, 3 rules"),
    ("Your plan: savings, caps, shared bills, income, goals and projects", nil),
    ("Investments, their prices and cash counts", nil),
    ("Alerts already sent", nil),
  ]
  /// The server's words (`workspace.startOverList`), in its order.
  static let startOverDeletes = startOverDeleteLines.map { $0.label }
  static let startOverKeeps = [
    "Your sign-in, passkeys and settings",
    "Phones that forward SMS, with their tokens",
    "Agent tokens and connected apps",
    "Alerts on your devices",
    "The activity log",
  ]
  static let startOverPhrase = "start over"

  /// `GET /v1/workspace`: the web's two lists, by label.
  func workspace() -> WorkspaceView {
    WorkspaceView(
      // After a reset the ledger is empty: nothing to count.
      deletes: Self.startOverDeleteLines.map { line in
        WorkspaceView.DeleteLine(label: line.label, summary: transactions.isEmpty ? nil : line.sample)
      },
      keeps: Self.startOverKeeps.map { WorkspaceView.Line(label: $0) },
      trackFrom: profile.trackFrom, defaultTrackFrom: today.firstOfMonth.description, today: today.description,
      phrase: Self.startOverPhrase, isDemo: profile.isDemo)
  }

  /// `POST /v1/workspace/reset`: the ledger goes, the places and categories come back as for a new
  /// owner, setup starts again; devices, tokens, push and the activity log stay.
  mutating func resetWorkspace(_ input: ResetWorkspaceInput) throws(APIError) -> ResetWorkspaceResult {
    guard TypedPhrase.matches(input.confirmation, Self.startOverPhrase) else {
      throw .invalidInput("Type \(Self.startOverPhrase) to confirm.")
    }
    let trackFrom = try requireTrackFrom(input.trackFrom)
    guard !profile.isDemo else { throw .permissionDenied("Start over is not available in the demo workspace") }
    let deleted = [
      "accounts": accounts.count + categories.count + incomeSources.count + people.count,
      "transactions": transactions.count,
      "statement_imports": imports.count,
      "questions": questions.count,
      "rules": rules.count,
      "goals": goals.count,
      "holdings": holdings.count,
    ]
    accounts = accounts.filter { $0.systemRole != nil }
    categories = categories.filter { $0.systemRole != nil }
    incomeSources = incomeSources.filter { $0.systemRole != nil }
    people = []
    aliases = [:]
    transactions = []
    questions = []
    taughtGroupKeys = []
    rules = []
    undoRecords = [:]
    imports = []
    importedContents = [:]
    plan = PlanView(
      savings: PlanView.Savings(mode: .fixed, value: 0, fromAccountId: nil, toAccountId: nil),
      reserved: Money(minor: 0, currency: currency), defaultCycleDays: plan.defaultCycleDays, incomeProfiles: [],
      caps: [], sharedBills: [], projects: [])
    savingsStatus = .proposed
    goals = []
    holdings = []
    let steps = SetupSteps(accountsDone: false, shortcutDone: false, firstImportDone: false, agentDone: false)
    profile.onboarding = OnboardingState(
      accountsDone: false, shortcutDone: devices.contains { $0.revokedAt == nil }, firstImportDone: false,
      agentDone: tokens.contains { $0.revokedAt == nil } || grants.contains { $0.revokedAt == nil }, dismissed: false,
      continued: steps)
    profile.trackFrom = trackFrom
    refreshPendingCounts()
    let total = deleted.values.reduce(0, +)
    record("reset_workspace", target: nil, id: nil)
    return ResetWorkspaceResult(trackFrom: trackFrom, deleted: deleted, deletedTotal: total)
  }
}
