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

/// `POST /v1/transactions/:id/refile`: the payment filed under the category, and the rule saved
/// with it (Undo: `undoRule`, then `editTransaction` back to the previous category).
public struct RefileResult: Codable, Hashable, Sendable {
  public var transaction: TransactionDetail
  /// Nil when no rule could be saved (as the preview said).
  public var rule: RuleRef?
  /// Other waiting payments the rule filed (their questions were answered by it).
  public var alsoFiledTransactionIds: [String]

  public init(transaction: TransactionDetail, rule: RuleRef?, alsoFiledTransactionIds: [String]) {
    self.transaction = transaction
    self.rule = rule
    self.alsoFiledTransactionIds = alsoFiledTransactionIds
  }
}
