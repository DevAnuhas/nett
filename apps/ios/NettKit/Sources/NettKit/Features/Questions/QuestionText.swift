import Foundation

/// Questions in plain words, as the web says them (apps/web/src/lib/questions/groups.ts,
/// answer-feedback.ts, card.ts; D-049, D-053). Pure, so every line is tested.
public enum QuestionText {
  // MARK: Groups

  /// "Nov", "Aug–Nov", "Aug–Nov 2025", "Dec 2025–Feb 2026": the year only when it is not this one.
  public static func monthSpan(first: String, last: String, today: LocalDate) -> String {
    guard let a = LocalDate(first), let b = LocalDate(last) else { return "" }
    let from = DayText.monthName(a.month)
    let to = DayText.monthName(b.month)
    if a.year != b.year { return "\(from) \(a.year)–\(to) \(b.year)" }
    let span = a.month == b.month ? from : "\(from)–\(to)"
    return b.year == today.year ? span : "\(span) \(b.year)"
  }

  /// "41 times · Rs 18,450 · Aug–Nov": how often, how much (whole units, D-053), which months.
  public static func groupFacts(_ group: QuestionGroup, today: LocalDate) -> String {
    let span = monthSpan(first: group.firstDate, last: group.lastDate, today: today)
    let facts = "\(group.count) times · \(MoneyFormatter.formatWhole(group.total.magnitude))"
    return span.isEmpty ? facts : "\(facts) · \(span)"
  }

  /// The outcome a group's button names (trust rule 1): "File 12 as Groceries".
  public static func fileGroup(_ count: Int, as label: String) -> String {
    "File \(count) as \(label)"
  }

  /// "Teach nett: 12 of 38 merchants".
  public static func progress(_ progress: ReviewProgress) -> String {
    "Teach Nett: \(progress.taught) of \(progress.total) \(progress.total == 1 ? "merchant" : "merchants")"
  }

  /// The snackbar after a group answer. "Filed <n>" is the card's count (fewer when some were
  /// answered elsewhere first); anything else the new rule filed is said apart (D-053).
  public static func groupFeedback(_ result: AnswerGroupResult, cardCount: Int, label: String) -> String {
    let resolved = result.resolvedQuestionIds.count
    let filed = min(cardCount, resolved)
    let more = resolved - filed
    let base = "Filed \(filed) as \(label) · Saved as a rule"
    return more == 0 ? base : "\(base) · It also filed \(more) more the rule matched"
  }

  // MARK: One at a time

  /// The snackbar after one answer: "Filed as Groceries · Saved as a rule" with Undo, or
  /// "Answered: It's still pending" with View, plus what else the answer resolved.
  public static func singleFeedback(_ result: AnswerQuestionResult, label: String) -> String {
    let others = result.autoResolvedQuestionIds.count
    let also = others == 0 ? "" : " · Also answered \(others) similar \(others == 1 ? "question" : "questions")"
    if result.rule != nil { return "Filed as \(label) · Saved as a rule\(also)" }
    return "Answered: \(label)\(also)"
  }

  /// After a rule was undone.
  public static func undone(_ result: UndoRuleResult) -> String {
    let count = result.revertedTransactionIds.count
    if count == 0 { return "Rule removed" }
    return "Rule removed. \(count) \(count == 1 ? "transaction is" : "transactions are") back in Questions."
  }

  /// A short flag for a question that should not wait, or nil (the web's `questionFlag`).
  public static func flag(_ question: QuestionCard) -> String? {
    switch question.kind {
    case .neverPosted, .amountMismatch, .cancelAmbiguous: "Does not add up"
    case .routeAccount: "Unknown account"
    default: question.urgent ? "Large amount" : nil
    }
  }

  /// "Record Rs 4,500.00 counted" (trust rule 1) for a cash-count answer.
  public static func recordCount(_ money: Money) -> String {
    "Record \(MoneyFormatter.format(money)) counted"
  }

  // MARK: Screen copy (the web's wording)

  public static let pageIntro =
    "Short answers that keep your ledger exact. Each answer is remembered, so the same question does not come back."
  public static let singlesTitle = "One at a time"
  public static let teachTitle = "Teach Nett"
  public static let allAnsweredTitle = "All answered"
  public static let allAnswered =
    "Nothing left to ask. New questions appear here when an SMS or a statement needs you."
  /// Under "Teach nett: N of N" once every group is answered (proposed wording).
  public static let allTaught = "Every merchant is taught. New ones appear here after your next import."
  public static let homeEmptyTitle = "Nothing to ask"
  public static let homeEmpty = "Questions appear here when an SMS or a statement needs you."
  /// A link to a question that is not listed: answered, or (proposed) a member of a group.
  /// A link to a question that is answered, dismissed or gone (the server's 404, B-008).
  public static let linkClosed = "This question is no longer open."
  /// A link whose question could not be read (offline, a server error).
  public static let linkUnreadable = "Nett couldn't open that question. Check you're online and try again."

  /// Home's section title: a group counts once, because it is one answer.
  public static func homeTitle(count: Int) -> String {
    count == 0 ? "Questions" : count == 1 ? "1 question" : "\(count) questions"
  }

  /// The alert title for a failed answer or Undo; its message is `APIError.userMessage`.
  public static func problemTitle(_ error: APIError) -> String {
    switch error {
    case .conflict, .notFound, .proposalRefused: "That changed in the meantime"
    case .offline: "You're offline"
    case .rateLimited: "Too many at once"
    default: "That didn't save"
    }
  }
}
