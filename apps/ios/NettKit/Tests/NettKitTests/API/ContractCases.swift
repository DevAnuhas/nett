import Foundation

@testable import NettKit

/// What a contract case returns: the value the client decoded (compared with the fixture's body),
/// or nil for calls that answer 204.
typealias ContractCall = @Sendable (LiveNettAPI, ContractFixture) async throws -> (any Encodable & Sendable)?

/// How the Swift client makes one fixture's call.
struct ContractCase: Sendable {
  /// Calls the client with arguments read from the fixture's request.
  let call: ContractCall
  /// The key the server wraps the returned list in (`{ institutions: [...] }`).
  var wrapperKey: String?
  /// Why the client sends a different request than the fixture records, when it does.
  var differentRequest: String?
  /// The call goes out with no token (the one route nobody signs in for): no Authorization header,
  /// and the token is never asked for.
  var signedOut = false
  /// Fields of the response the client does not read on purpose, as paths with `[]` for any index
  /// (`lines[].note`), each with why. The round trip (ContractModelTests) excuses only their
  /// absence from the model, and fails once one is no longer in the fixture, so none outlives its
  /// reason.
  var unread: [String: String] = [:]
}

/// One case per fixture in `packages/app-api/fixtures` (a test fails, naming them, when a fixture
/// has no case here or a case has no fixture).
enum ContractCases {
  static let all: [String: ContractCase] = [
    // Home, profile
    "get-home": ContractCase { api, f in try await api.home(queueLimit: try f.queryInt("queueLimit")) },
    "get-home-queue-limit": ContractCase { api, f in try await api.home(queueLimit: try f.queryInt("queueLimit")) },
    "get-me": ContractCase { api, _ in try await api.me() },
    "patch-me": ContractCase { api, f in try await api.updateMe(try f.body(ProfilePatch.self)) },
    "patch-me-onboarding": ContractCase { api, f in try await api.updateMe(try f.body(ProfilePatch.self)) },
    "patch-me-track-from": ContractCase { api, f in try await api.updateMe(try f.body(ProfilePatch.self)) },

    // Places
    "get-accounts": ContractCase { api, _ in try await api.accounts() },
    "get-account": ContractCase { api, f in try await api.account(id: try f.segment(2)) },
    "post-account": ContractCase { api, f in try await api.createAccount(try f.body(CreateAccountInput.self)) },
    "patch-account": ContractCase { api, f in
      try await api.updateAccount(id: try f.segment(2), try f.body(UpdateAccountInput.self))
    },
    "post-account-alias": ContractCase { api, f in
      try await api.addAlias(accountId: try f.segment(2), try f.body(AccountAliasInput.self))
      return nil
    },
    "post-account-archive": ContractCase { api, f in
      try await api.archiveAccount(id: try f.segment(2))
      return nil
    },
    "get-institutions": ContractCase(call: { api, _ in try await api.institutions() }, wrapperKey: "institutions"),

    // Transactions
    "get-transactions": ContractCase { api, f in try await api.transactions(try transactionFilter(f)) },
    "get-transactions-next-page": ContractCase { api, f in try await api.transactions(try transactionFilter(f)) },
    "get-transactions-by-account": ContractCase { api, f in try await api.transactions(try transactionFilter(f)) },
    "get-transactions-by-category": ContractCase { api, f in try await api.transactions(try transactionFilter(f)) },
    "get-transactions-by-person": ContractCase { api, f in try await api.transactions(try transactionFilter(f)) },
    "get-transactions-by-project": ContractCase { api, f in try await api.transactions(try transactionFilter(f)) },
    "get-transaction": ContractCase { api, f in try await api.transaction(id: try f.segment(2)) },
    "post-transaction": ContractCase { api, f in try await api.addTransaction(try f.body(AddTransactionInput.self)) },
    "patch-transaction": ContractCase { api, f in
      try await api.editTransaction(id: try f.segment(2), try f.body(EditTransactionInput.self))
    },
    "patch-transaction-project": ContractCase { api, f in
      try await api.editTransaction(id: try f.segment(2), try f.body(EditTransactionInput.self))
    },
    "post-transaction-void": ContractCase { api, f in
      try await api.voidTransaction(id: try f.segment(2), reason: try f.body(VoidTransactionInput.self).reason)
      return nil
    },
    "get-transaction-refile-preview": ContractCase { api, f in
      try await api.refilePreview(id: try f.segment(2), categoryId: f.query("categoryId") ?? "")
    },
    "post-transaction-refile": ContractCase { api, f in
      try await api.refile(id: try f.segment(2), categoryId: try f.body(RefileInput.self).categoryId)
    },

    // Questions and rules
    "get-questions": ContractCase { api, f in try await api.reviewQueue(limit: try f.queryInt("limit")) },
    "get-merchant-logos": ContractCase(
      call: { api, f in try await api.merchantLogos(limit: try f.queryInt("limit")) }, wrapperKey: "logos"),
    "get-question": ContractCase { api, f in try await api.question(id: try f.segment(2)) },
    "post-question-explain": ContractCase { api, f in
      try await api.explainQuestion(id: try f.segment(2), try f.body(ExplainInput.self))
    },
    "post-proposal-answer": ContractCase { api, f in
      try await api.answerProposal(id: try f.segment(2), try f.body(AnswerProposalInput.self))
    },
    "post-proposal-confirm": ContractCase { api, f in
      try await api.confirmProposal(id: try f.segment(2), version: try f.body(ProposalVersionInput.self).version)
    },
    "post-proposal-remember": ContractCase { api, f in try await api.rememberProposal(id: try f.segment(2)) },
    "get-memory": ContractCase(call: { api, _ in try await api.memory() }, wrapperKey: "facts"),
    "patch-memory-fact": ContractCase { api, f in
      try await api.updateMemoryFact(id: try f.segment(2), try f.body(MemoryFactPatch.self))
    },
    "delete-memory-fact": ContractCase { api, f in
      try await api.deleteMemoryFact(id: try f.segment(2))
      return nil
    },
    "post-proposal-undo": ContractCase { api, f in
      try await api.undoProposal(id: try f.segment(2), version: try f.body(ProposalVersionInput.self).version)
    },
    "post-question-answer": ContractCase { api, f in
      try await api.answerQuestion(id: try f.segment(2), try f.body(QuestionAnswer.self))
    },
    "post-question-answer-custom": ContractCase { api, f in
      try await api.answerQuestion(id: try f.segment(2), try f.body(QuestionAnswer.self))
    },
    "post-question-dismiss": ContractCase { api, f in
      try await api.dismissQuestion(id: try f.segment(2))
      return nil
    },
    "post-question-group-answer": ContractCase { api, f in
      try await api.answerGroup(try f.body(AnswerGroupInput.self))
    },
    "get-rules": ContractCase(call: { api, _ in try await api.rules() }, wrapperKey: "rules"),
    "post-rule-undo": ContractCase { api, f in try await api.undoRule(id: try f.segment(2)) },

    // Statements and receipts
    "get-imports": ContractCase { api, f in try await api.imports(limit: try f.queryInt("limit")) },
    "get-import": ContractCase { api, f in try await api.importResult(id: try f.segment(2)) },
    "post-import": ContractCase { api, f in try await api.importStatement(try f.body(StatementUpload.self)) },
    "post-import-unreadable": ContractCase { api, f in try await api.importStatement(try f.body(StatementUpload.self)) },
    "post-receipt": ContractCase { api, f in try await api.attachReceipt(try f.body(ReceiptUpload.self)) },

    // Cash, people, plan, spending
    "post-cash-count": ContractCase { api, f in
      try await api.recordCashCount(try f.body(RecordCashCountInput.self))
    },
    "get-people": ContractCase(call: { api, _ in try await api.people() }, wrapperKey: "people"),
    "post-people-settle": ContractCase { api, f in try await api.settlePerson(try f.body(SettlePersonInput.self)) },
    "get-plan": ContractCase { api, _ in try await api.plan() },
    "post-plan": ContractCase { api, f in try await api.setPlan(try f.body(SetPlanInput.self)) },
    "post-plan-project": ContractCase { api, f in try await api.setPlan(try f.body(SetPlanInput.self)) },
    "get-recurring": ContractCase { api, _ in try await api.recurringCharges() },
    "post-recurring-decision-missing": ContractCase { api, f in
      try await api.decideRecurringCharge(try f.body(RecurringDecisionInput.self))
      return nil
    },
    "get-spending": ContractCase { api, f in try await api.spending(try spendingQuery(f)) },
    "get-spending-projects": ContractCase { api, f in try await api.spending(try spendingQuery(f)) },

    // Devices and push
    "get-capture": ContractCase { api, _ in try await api.bankSMSCapture() },
    "get-devices": ContractCase(call: { api, _ in try await api.devices() }, wrapperKey: "devices"),
    "post-device": ContractCase { api, f in try await api.createDevice(name: try f.body(CreateDeviceInput.self).name) },
    "get-sms-senders": ContractCase(call: { api, _ in try await api.smsSenders() }, wrapperKey: "senders"),
    "post-sms-sender": ContractCase { api, f in try await api.bindSmsSender(try f.body(SmsSenderInput.self)) },
    "delete-sms-sender": ContractCase { api, f in
      // The recorded path carries the sender percent-encoded (`%2B94…`); the client encodes it.
      guard let sender = try f.segment(2).removingPercentEncoding else {
        throw ContractFixture.Missing(what: "\(f.name): segment 2 is not percent-encoded text")
      }
      try await api.unbindSmsSender(sender)
      return nil
    },
    "delete-device": ContractCase { api, f in
      try await api.revokeDevice(id: try f.segment(2))
      return nil
    },
    "post-push-token": ContractCase { api, f in
      try await api.registerPushToken(try f.body(PushTokenInput.self))
      return nil
    },
    "delete-push-token": ContractCase { api, f in
      try await api.unregisterPushToken(try f.segment(2))
      return nil
    },

    // Agents and audit
    "get-agents": ContractCase { api, _ in try await api.agents() },
    "post-agent-token": ContractCase { api, f in
      try await api.createAgentToken(try f.body(CreateAgentTokenInput.self))
    },
    "delete-agent-token": ContractCase { api, f in
      try await api.revokeAgentToken(id: try f.segment(2))
      return nil
    },
    "delete-oauth-grant": ContractCase { api, f in
      try await api.revokeOAuthGrant(id: try f.segment(2))
      return nil
    },
    "get-audit": ContractCase(
      call: { api, f in try await api.audit(limit: try f.queryInt("limit"), before: try f.queryInt64("before")) },
      wrapperKey: "entries"),
    "get-audit-before": ContractCase(
      call: { api, f in try await api.audit(limit: try f.queryInt("limit"), before: try f.queryInt64("before")) },
      wrapperKey: "entries"),

    // Start over
    "get-workspace": ContractCase { api, _ in try await api.workspace() },
    "post-workspace-reset": ContractCase { api, f in
      try await api.resetWorkspace(try f.body(ResetWorkspaceInput.self))
    },

    // Delete account
    "get-account-deletion": ContractCase { api, _ in try await api.accountDeletion() },
    "post-account-delete-stopped": ContractCase { api, f in
      try await api.deleteAccount(try f.body(DeleteAccountInput.self))
    },
    // Explore the demo, from the sign-in screen: nobody is signed in yet.
    "post-demo-session": ContractCase(call: { api, _ in try await api.demoSession() }, signedOut: true),
    "post-account-delete": ContractCase { api, f in
      try await api.deleteAccount(try f.body(DeleteAccountInput.self))
    },

    // Errors: the same calls, answered with the server's error envelopes.
    "error-400-invalid-input": ContractCase { api, f in
      try await api.addTransaction(try f.body(AddTransactionInput.self))
    },
    "error-401-unauthorized": ContractCase { api, f in try await api.home(queueLimit: try f.queryInt("queueLimit")) },
    "error-401-session-ended": ContractCase { api, f in try await api.home(queueLimit: try f.queryInt("queueLimit")) },
    "error-403-permission-denied": ContractCase { api, f in
      try await api.createDevice(name: try f.body(CreateDeviceInput.self).name)
    },
    "error-404-not-found": ContractCase { api, f in try await api.transaction(id: try f.segment(2)) },
    "error-405-method-not-allowed": ContractCase(
      call: { api, _ in try await api.me() },
      differentRequest: "the app never sends PUT: no NettAPI method can; the fixture pins the 405 envelope"),
    "error-409-conflict": ContractCase { api, f in try await api.createAccount(try f.body(CreateAccountInput.self)) },
    "error-409-ai-off": ContractCase { api, f in
      try await api.explainQuestion(id: try f.segment(2), try f.body(ExplainInput.self))
    },
    "error-409-proposal-version": ContractCase { api, f in
      try await api.confirmProposal(id: try f.segment(2), version: try f.body(ProposalVersionInput.self).version)
    },
    "error-409-proposal-answer-version": ContractCase { api, f in
      try await api.answerProposal(id: try f.segment(2), try f.body(AnswerProposalInput.self))
    },
    "error-413-payload-too-large": ContractCase { api, f in
      try await api.addTransaction(try f.body(AddTransactionInput.self))
    },
    "error-429-rate-limited": ContractCase { api, f in try await api.updateMe(try f.body(ProfilePatch.self)) },
    "error-503-unavailable": ContractCase { api, f in try await api.home(queueLimit: try f.queryInt("queueLimit")) },
  ]

  /// Every case name, sorted (the parameterised tests run over these).
  static let names: [String] = all.keys.sorted()

  /// `TransactionFilter` from the fixture's query, every key the server reads.
  static func transactionFilter(_ f: ContractFixture) throws -> TransactionFilter {
    TransactionFilter(
      accountId: f.query("accountId"), categoryId: f.query("categoryId"), personId: f.query("personId"),
      projectId: f.query("projectId"), state: f.queryList("state")?.map(TxnState.init(rawValue:)),
      kind: f.queryList("kind")?.map(TxnKind.init(rawValue:)), from: f.query("from"), to: f.query("to"),
      search: f.query("search"), minAbsMinor: try f.queryInt64("minAbsMinor"), limit: try f.queryInt("limit"),
      cursor: f.query("cursor"))
  }

  /// `SpendingQuery` from the fixture's query.
  static func spendingQuery(_ f: ContractFixture) throws -> SpendingQuery {
    let groupBy = try f.query("groupBy").map { raw in
      guard let value = SpendingGroupBy(rawValue: raw) else {
        throw ContractFixture.Missing(what: "\(f.name) groupBy \(raw) is not a SpendingGroupBy")
      }
      return value
    }
    return SpendingQuery(
      from: f.query("from"), to: f.query("to"), groupBy: groupBy, includeProjects: try f.queryBool("includeProjects"))
  }
}
