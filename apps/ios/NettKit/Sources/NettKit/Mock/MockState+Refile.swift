import Foundation

/// Change category that saves a rule (`refilePreview` / `refile`), as the server does it
/// (packages/app-api/src/refile.ts): the payment is filed, a rule for its merchant (else its
/// description) is saved, and other payments waiting in Questions that the rule matches are filed
/// with it. The re-filed payment is not linked to the rule, so `undoRule` leaves it and sends only
/// the others back to Questions.
extension MockState {
  /// What re-filing would do: the payment, the category, the rule's pattern (nil: no rule) and the
  /// waiting questions it would answer.
  struct RefilePlan {
    var index: Int
    var category: NamedRef
    var rule: (pattern: String, field: RuleMatchField)?
    var waiting: [MockQuestion]
  }

  /// Places a picker never offers (filing under them answers nothing).
  static let notAnAnswer: Set<SystemRole> = [.uncategorised, .unidentified, .cashUntracked]

  func refilePlan(id: String, categoryId: String) throws(APIError) -> RefilePlan {
    guard let index = transactions.firstIndex(where: { $0.id == id }) else { throw .notFound("transaction not found") }
    let payment = transactions[index]
    guard payment.state != .void else { throw .conflict("This payment is void.") }
    guard !payment.hasOpenQuestion else {
      throw .conflict("This payment has an open question: answer it in Questions.")
    }
    guard let place = categories.first(where: { $0.id == categoryId }) else { throw .notFound("account not found") }
    if let role = place.systemRole, Self.notAnAnswer.contains(role) {
      throw .invalidInput("\(place.name) files nothing: pick a category.")
    }
    let rule = Self.rulePattern(for: payment)
    let waiting = rule.map { rule in
      questions.filter { question in
        guard [.categorize, .transferOrSpend].contains(question.card.kind),
          let other = transactions.first(where: { $0.id == question.card.transaction?.id }),
          other.id != payment.id, other.state != .void
        else { return false }
        return Self.matches(other, rule) && (other.amount.minor < 0) == (payment.amount.minor < 0)
      }
    }
    return RefilePlan(index: index, category: place.ref, rule: rule, waiting: waiting ?? [])
  }

  func refilePreview(id: String, categoryId: String) throws(APIError) -> RefilePreview {
    let plan = try refilePlan(id: id, categoryId: categoryId)
    let rule = plan.rule.map { rule in
      RefilePreview.Rule(
        summary: ruleSummary(pattern: rule.pattern, field: rule.field, classification: .categorize(categoryId: categoryId)))
    }
    return RefilePreview(rule: rule, alsoFiledTransactionIds: plan.waiting.compactMap { $0.card.transaction?.id })
  }

  mutating func refile(id: String, categoryId: String) throws(APIError) -> RefileResult {
    let plan = try refilePlan(id: id, categoryId: categoryId)
    let classification = Classification.categorize(categoryId: categoryId)
    try classify(plan.index, as: classification)
    transactions[plan.index].rule = nil
    var ruleRef: RefileResult.Rule?
    var filed: [TransactionDetail] = []
    if let rule = plan.rule {
      let indices = plan.waiting.compactMap { question in transactions.firstIndex { $0.id == question.card.transaction?.id } }
      filed = indices.map { transactions[$0] }
      for index in indices { try classify(index, as: classification) }
      // An identical active rule the owner already had is reused, as the server does (created: false).
      if let existing = rules.first(where: {
        $0.active && $0.matchField == rule.field && $0.pattern == rule.pattern && $0.action == .classify(classification)
      }) {
        let reused = RuleRef(id: existing.id, summary: existing.summary)
        for index in indices { transactions[index].rule = reused }
        resolve(plan.waiting.map(\.card.id))
        ruleRef = RefileResult.Rule(id: existing.id, summary: existing.summary, created: false)
      } else {
        let saved = saveRule(
          pattern: rule.pattern, field: rule.field, classification: classification, hits: indices.count + 1, origin: .manual)
        for index in indices { transactions[index].rule = saved }
        undoRecords[saved.id] = UndoRecord(questions: plan.waiting, transactions: filed, taughtGroupKey: nil)
        resolve(plan.waiting.map(\.card.id))
        ruleRef = RefileResult.Rule(id: saved.id, summary: saved.summary, created: true)
      }
    }
    record("refile_transaction", target: "transaction", id: id)
    return RefileResult(transaction: transactions[plan.index], rule: ruleRef, alsoFiledTransactionIds: filed.map(\.id))
  }

  /// The merchant when it has three letters or more, else the description without digits (the
  /// server's `subjectPattern`, simplified); nil when neither has three letters.
  static func rulePattern(for payment: TransactionDetail) -> (pattern: String, field: RuleMatchField)? {
    if let merchant = payment.merchant, letterCount(merchant) >= 3 { return (merchant.uppercased(), .merchant) }
    let description = payment.description.uppercased().filter { !$0.isNumber }
      .split(separator: " ").joined(separator: " ")
    return letterCount(description) >= 3 ? (description, .description) : nil
  }

  static func matches(_ payment: TransactionDetail, _ rule: (pattern: String, field: RuleMatchField)) -> Bool {
    switch rule.field {
    case .merchant: payment.merchant?.uppercased() == rule.pattern
    default: payment.description.uppercased().contains(rule.pattern)
    }
  }

  private static func letterCount(_ text: String) -> Int { text.filter(\.isLetter).count }
}
