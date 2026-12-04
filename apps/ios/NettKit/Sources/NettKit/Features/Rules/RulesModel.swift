import Foundation
import Observation

/// Plain words for rules (web `lib/format/rule.ts`, `UndoRuleButton`, `undoFeedback`). Pure.
public enum RuleWording {
  /// `Filed 3 transactions, last on 28 Nov` / `Not used yet`.
  public static func usage(_ rule: RuleView, today: LocalDate, timeZone: TimeZone) -> String {
    guard rule.hitCount > 0, let last = rule.lastHitAt else { return "Not used yet" }
    let times = rule.hitCount == 1 ? "Filed 1 transaction" : "Filed \(rule.hitCount) transactions"
    let day = PlacesFormat.localDate(last, in: timeZone)
    return "\(times), last on \(PlacesFormat.shortDate(day, today: today))"
  }

  /// `From your answer, 12 Oct`.
  public static func origin(_ rule: RuleView, today: LocalDate, timeZone: TimeZone) -> String {
    let via: String
    switch rule.createdVia {
    case .answer: via = "From your answer"
    case .agent: via = "Added by your agent"
    case .manual: via = "Written by you"
    case .seed: via = "Part of the demo"
    case .unknown: via = "Added"
    }
    return "\(via), \(PlacesFormat.shortDate(PlacesFormat.localDate(rule.createdAt, in: timeZone), today: today))"
  }

  /// `Undone 30 Oct` for the undone section.
  public static func undone(_ rule: RuleView, today: LocalDate, timeZone: TimeZone) -> String {
    guard let at = rule.undoneAt else { return "Undone" }
    return "Undone \(PlacesFormat.shortDate(PlacesFormat.localDate(at, in: timeZone), today: today))"
  }

  public static let confirmTitle = "Undo this rule?"
  public static let confirmButton = "Undo rule"
  public static let keepButton = "Keep it"

  /// The confirmation states how many payments go back to Questions (trust rule 3).
  public static func confirmMessage(_ rule: RuleView) -> String {
    let consequence = rule.hitCount == 0
      ? "It has not filed anything yet."
      : rule.hitCount == 1
        ? "The transaction it filed goes back to Questions."
        : "The \(rule.hitCount) transactions it filed go back to Questions."
    return "\(rule.summary). \(consequence)"
  }

  /// After the server undid it, with its count: `Rule removed. 3 transactions are back in Questions.`
  public static func undoneMessage(revertedCount: Int) -> String {
    if revertedCount == 0 { return "Rule removed" }
    return "Rule removed. \(revertedCount) \(revertedCount == 1 ? "transaction is" : "transactions are") back in Questions."
  }

  /// VoiceOver for a rule row.
  public static func accessibilityValue(_ rule: RuleView, today: LocalDate, timeZone: TimeZone) -> String {
    "\(usage(rule, today: today, timeZone: timeZone)). \(origin(rule, today: today, timeZone: timeZone))"
  }
}

/// The Rules screen: active rules with their track record, undone rules apart, and undoing one.
@Observable
@MainActor
public final class RulesModel {
  private let api: any NettAPI
  public private(set) var rules: [RuleView] = []
  public private(set) var hasLoaded = false
  public private(set) var isLoading = false
  public private(set) var loadError: APIError?
  /// The rule being undone, for its row's progress.
  public private(set) var undoingId: String?
  /// What the last undo did, in the server's numbers.
  public private(set) var lastResult: String?
  /// True when the last undo sent transactions back to Questions.
  public private(set) var lastSentToQuestions = false

  public init(api: any NettAPI) {
    self.api = api
  }

  public func load() async {
    isLoading = true
    defer { isLoading = false }
    let api = self.api
    do {
      rules = try await api.rules()
      loadError = nil
      hasLoaded = true
    } catch {
      guard let failure = placesFailure(error) else { return }
      loadError = failure
    }
  }

  /// Active rules, newest first.
  public var active: [RuleView] { rules.filter(\.active).sorted { $0.createdAt > $1.createdAt } }

  /// Undone rules, most recently undone first.
  public var undone: [RuleView] {
    rules.filter { !$0.active }.sorted { ($0.undoneAt ?? $0.createdAt) > ($1.undoneAt ?? $1.createdAt) }
  }

  /// Undoes a rule; the result line uses the server's reverted count.
  public func undo(_ rule: RuleView) async throws(APIError) {
    guard undoingId == nil else { return }
    undoingId = rule.id
    defer { undoingId = nil }
    let api = self.api
    let result = try await placesCall { try await api.undoRule(id: rule.id) }
    lastResult = RuleWording.undoneMessage(revertedCount: result.revertedTransactionIds.count)
    lastSentToQuestions = !result.revertedTransactionIds.isEmpty
    await load()
  }

  public func clearLastResult() {
    lastResult = nil
    lastSentToQuestions = false
  }
}
