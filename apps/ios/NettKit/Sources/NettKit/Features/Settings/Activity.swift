import Foundation
import Observation

/// One activity log row in plain words, as the web writes it (apps/web/src/lib/settings/
/// activity-row.ts, activity-labels.ts): what happened, who did it, whether it was allowed. Nothing
/// nett generates is shown raw: no action ids, no actor codes, no client ids. The app's own
/// actions (`app.*`, actor `web` labelled "nett for iPhone") read as the web's, "on the iPhone".
public struct ActivityRow: Equatable, Sendable {
  public var what: String
  public var who: String
  public var outcome: String
  public var isProblem: Bool
}

public enum ActivityLabels {
  /// The web's table (ingest, mcp, cron, web, system), plus the app's actions.
  static let labels: [String: String] = {
    var all: [String: String] = [
      "ingest.sms": "Phone sent a bank SMS",
      "ingest.test": "Phone sent a test alert",
      "mcp.unknown_tool": "Agent asked for something Nett does not have",
      "system.backfill_question_groups": "Open questions grouped by merchant (one-off update)",
      // Start over's own row, written by the reset itself (web or app).
      "workspace.reset": "Ledger wiped: Nett starts counting again",
    ]
    let agent: [String: String] = [
      "get_balances": "Agent read your balances",
      "list_transactions": "Agent read your transactions",
      "get_spending": "Agent read your spending",
      "get_review_queue": "Agent read your open questions",
      "get_people_balances": "Agent read who owes what",
      "get_safe_to_spend": "Agent read Safe to spend",
      "list_memory": "Agent read what Nett remembers",
      "get_goals": "Agent read your goals",
      "get_holdings": "Agent read your holdings",
      "get_import_status": "Agent checked your statement imports",
      "add_transaction": "Agent added a transaction",
      "resolve_question": "Agent answered a question",
      "resolve_group": "Agent answered a group of questions",
      "add_rule": "Agent added a rule",
      "undo_rule": "Agent undid a rule",
      "import_statement": "Agent imported a statement",
      "record_cash_count": "Agent recorded a cash count",
      "attach_receipt": "Agent attached a receipt",
      "settle_person": "Agent recorded a settlement",
      "set_plan": "Agent changed your plan",
      "explain_question": "Agent asked Nett to work out a payment from words it sent",
      "answer_proposal": "Agent answered Nett’s question about a payment",
      "confirm_proposal": "Agent confirmed what Nett worked out",
      "undo_proposal": "Agent undid what Nett worked out",
      "remember_proposal": "Agent asked Nett to remember something about a payment",
    ]
    let scheduled: [String: String] = [
      "digest": "Evening digest sent",
      "cash_check": "Weekly cash count asked",
      "review_sweep": "Daily check of your ledger",
      "demo_reset": "Demo data reset automatically",
    ]
    let you: [String: String] = [
      "answer_question": "You answered a question",
      "answer_group": "You answered a merchant’s questions at once",
      "import_statement": "You imported a statement",
      "add_person": "You added a person",
      "add_transaction": "You added a payment",
      "attach_receipt": "You attached a receipt",
      "create_account": "You added an account",
      "create_agent_token": "You created an agent token",
      "create_device": "You added a device",
      "oauth_consent": "You connected an app",
      "record_cash_count": "You counted your cash",
      "revoke_agent_token": "You revoked an agent token",
      "revoke_device": "You revoked a device",
      "revoke_oauth_grant": "You disconnected an app",
      "set_plan": "You changed your plan",
      "settle_person": "You recorded a settlement",
      "undo_rule": "You undid a rule",
      "update_profile": "You updated your profile",
      "push_subscribe": "You turned on alerts on a device",
      "push_unsubscribe": "You turned off alerts on a device",
      "demo_sign_in": "Signed in to the demo",
      "start_over": "You started over",
    ]
    // The app API's audit names (docs/ios/ARCHITECTURE.md §4.2), in the web's words.
    let app: [String: String] = [
      "update_profile": "You updated your profile",
      "create_account": "You added an account",
      "update_account": "You changed an account",
      "archive_account": "You archived an account",
      "add_alias": "You added a name for an account",
      "add_transaction": "You added a payment",
      "edit_transaction": "You changed a transaction",
      "void_transaction": "You removed a transaction",
      "resolve_question": "You answered a question",
      "resolve_group": "You answered a merchant’s questions at once",
      "dismiss_question": "You dismissed a question",
      "undo_rule": "You undid a rule",
      "import_statement": "You imported a statement",
      "attach_receipt": "You attached a receipt",
      "record_cash_count": "You counted your cash",
      "settle_person": "You recorded a settlement",
      "set_plan": "You changed your plan",
      "create_device": "You added a device",
      "revoke_device": "You revoked a device",
      "register_push": "You turned on alerts on a device",
      "unregister_push": "You turned off alerts on a device",
      "create_agent_token": "You created an agent token",
      "revoke_agent_token": "You revoked an agent token",
      "revoke_grant": "You disconnected an app",
      "reset_workspace": "You started over",
      "demo_sign_in": "Signed in to the demo",
    ]
    let explanationAndMemory = [
      "explain_question": "You asked Nett to work out a payment from your words",
      "answer_proposal": "You answered Nett’s question about a payment",
      "confirm_proposal": "You confirmed what Nett worked out",
      "undo_proposal": "You undid what Nett worked out",
      "remember_proposal": "You asked Nett to remember something about a payment",
      "update_memory_fact": "You changed something Nett remembers",
      "delete_memory_fact": "You deleted something Nett remembers",
    ]
    for (name, label) in explanationAndMemory {
      all["web.\(name)"] = label
      all["app.\(name)"] = label
    }
    for (prefix, table) in [("mcp", agent), ("cron", scheduled), ("web", you), ("app", app)] {
      for (name, label) in table { all["\(prefix).\(name)"] = label }
    }
    return all
  }()

  /// For an action the table does not know yet: general words by its family, never its name.
  static let families: [String: String] = [
    "web": "You made a change",
    "app": "You made a change",
    "mcp": "Your agent made a request",
    "cron": "Nett ran a scheduled task",
    "ingest": "A device sent Nett something",
  ]

  /// A name the owner gave (device, token, app), or nil when there is none to show.
  static func ownName(_ label: String?) -> String? {
    let name = label?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    return name.isEmpty || UUID(uuidString: name) != nil ? nil : name
  }

  public static func what(_ action: String) -> String {
    if let label = labels[action] { return label }
    let family = String(action.prefix { $0 != "." })
    return families[family] ?? "Something changed"
  }

  public static func row(_ entry: AuditEntryView) -> ActivityRow {
    let name = ownName(entry.actorLabel)
    let who: String
    switch entry.actorType {
    case .web: who = entry.action.hasPrefix("app.") ? "You, on the iPhone" : "You, on the web"
    case .device: who = name.map { "Device: \($0)" } ?? "A device"
    case .agentToken: who = name.map { "Agent token: \($0)" } ?? "An agent token"
    case .oauth: who = name.map { "Connected app: \($0)" } ?? "A connected app"
    case .system: who = "Nett"
    case .unknown: who = "Someone"
    }
    let outcome: String
    switch entry.outcome {
    case .ok: outcome = "Done"
    case .denied: outcome = "Refused"
    case .error: outcome = "Failed"
    case .unknown: outcome = "Recorded"
    }
    return ActivityRow(what: what(entry.action), who: who, outcome: outcome, isProblem: entry.outcome != .ok)
  }
}

/// Settings → Activity log: newest first, a page at a time (`GET /v1/audit?limit&before`).
@MainActor
@Observable
public final class ActivityModel {
  public static let pageSize = 50

  public private(set) var entries: [AuditEntryView] = []
  public private(set) var hasLoaded = false
  public private(set) var isLoading = false
  public private(set) var isLoadingMore = false
  public private(set) var hasMore = false
  public private(set) var error: String?

  private let api: any NettAPI

  public init(api: any NettAPI) {
    self.api = api
  }

  /// The first page (also pull to refresh).
  public func load() async {
    guard !isLoading else { return }
    isLoading = true
    defer { isLoading = false }
    do {
      let page = try await api.audit(limit: Self.pageSize, before: nil)
      entries = page
      hasMore = page.count == Self.pageSize
      error = nil
      hasLoaded = true
    } catch {
      self.error = APIError.userMessage(for: error)
    }
  }

  /// The next page, older than the last row (called when the last row appears).
  public func loadMore() async {
    guard hasMore, !isLoadingMore, !isLoading, let last = entries.last else { return }
    isLoadingMore = true
    defer { isLoadingMore = false }
    do {
      let page = try await api.audit(limit: Self.pageSize, before: last.id)
      let known = Set(entries.map(\.id))
      entries += page.filter { !known.contains($0.id) }
      hasMore = page.count == Self.pageSize
      error = nil
    } catch {
      self.error = APIError.userMessage(for: error)
    }
  }
}
