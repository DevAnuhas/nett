import Foundation

/// `GET /v1/transactions/:id/refile-preview?categoryId=`: what re-filing a payment under a
/// category would do, before it does it (docs/ios/API.md, "Change category saves a rule").
public struct RefilePreview: Codable, Hashable, Sendable {
  /// The rule it would save; only its words, it does not exist yet.
  public struct Rule: Codable, Hashable, Sendable {
    /// 'Merchant is "SAMPLE CAFE" -> Groceries'.
    public var summary: String

    public init(summary: String) { self.summary = summary }
  }

  /// Nil when the payment has nothing safe to match on: only it is filed, no rule is saved.
  public var rule: Rule?
  /// Other payments waiting in Questions that the rule would file at once.
  public var alsoFiledTransactionIds: [String]

  public init(rule: Rule?, alsoFiledTransactionIds: [String]) {
    self.rule = rule
    self.alsoFiledTransactionIds = alsoFiledTransactionIds
  }
}

/// `POST /v1/transactions/:id/refile`: the payment filed under the category, and the rule it files
/// by. Undo never reverses more than the refile did: `undoRule` only for a rule it `created`, then
/// `editTransaction` back to the previous category.
public struct RefileResult: Codable, Hashable, Sendable {
  /// The rule the payment is filed by.
  public struct Rule: Codable, Hashable, Sendable, Identifiable {
    public var id: String
    /// 'Merchant is "SAMPLE CAFE" -> Groceries'.
    public var summary: String
    /// True when this refile saved it; false when the owner already had an identical active rule,
    /// which was reused (Undo then leaves it in place).
    public var created: Bool

    public init(id: String, summary: String, created: Bool) {
      self.id = id
      self.summary = summary
      self.created = created
    }
  }

  public var transaction: TransactionDetail
  /// Nil when no rule could be derived (as the preview said).
  public var rule: Rule?
  /// Other waiting payments the rule filed (their questions were answered by it).
  public var alsoFiledTransactionIds: [String]

  public init(transaction: TransactionDetail, rule: Rule?, alsoFiledTransactionIds: [String]) {
    self.transaction = transaction
    self.rule = rule
    self.alsoFiledTransactionIds = alsoFiledTransactionIds
  }
}
