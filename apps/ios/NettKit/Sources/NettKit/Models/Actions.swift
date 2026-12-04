// Tagged unions keyed on `type` (packages/core/src/types.ts): RuleAction, OptionAction and the
// custom answer of QuestionAnswer. The five shapes every one of them can take (categorize, person,
// split, transfer, income) are `Classification`, written once. Each union decodes a `type` this app
// version does not know as `.unknown(<whole object>)` and encodes it back unchanged.

/// One person's share of a split: integer weight >= 1.
public struct PersonShare: Codable, Hashable, Sendable {
  public var personId: String
  public var weight: Int

  public init(personId: String, weight: Int) {
    self.personId = personId
    self.weight = weight
  }
}

/// A split: my share goes to `categoryId`, each person's share becomes what they owe me.
public struct Split: Codable, Hashable, Sendable {
  public var categoryId: String
  public var shares: [PersonShare]
  /// My weight (>= 0). 0 = the whole amount is theirs.
  public var myWeight: Int

  public init(categoryId: String, shares: [PersonShare], myWeight: Int) {
    self.categoryId = categoryId
    self.shares = shares
    self.myWeight = myWeight
  }
}

/// The classifying answers a rule can be saved from: the shapes shared by `RuleAction`,
/// `OptionAction` and `CustomAnswer`.
public enum Classification: Hashable, Sendable {
  /// `{ type: 'categorize', categoryId }`
  case categorize(categoryId: String)
  /// `{ type: 'person', personId }`: the whole amount to or from a person.
  case person(personId: String)
  /// `{ type: 'split', categoryId, shares, myWeight }`
  case split(Split)
  /// `{ type: 'transfer', toAccountId }`: an own-account transfer.
  case transfer(toAccountId: String)
  /// `{ type: 'income', incomeAccountId }`
  case income(incomeAccountId: String)

  /// The `type` tag.
  public var type: String {
    switch self {
    case .categorize: "categorize"
    case .person: "person"
    case .split: "split"
    case .transfer: "transfer"
    case .income: "income"
    }
  }

  static let types: Set<String> = ["categorize", "person", "split", "transfer", "income"]

  /// Decodes the fields of a variant whose tag is one of `types`.
  init(type: String, from decoder: any Decoder) throws {
    let container = try TaggedCoding.container(decoder)
    switch type {
    case "categorize": self = .categorize(categoryId: try container.decode(String.self, forKey: "categoryId"))
    case "person": self = .person(personId: try container.decode(String.self, forKey: "personId"))
    case "split": self = .split(try Split(from: decoder))
    case "transfer": self = .transfer(toAccountId: try container.decode(String.self, forKey: "toAccountId"))
    case "income":
      self = .income(incomeAccountId: try container.decode(String.self, forKey: "incomeAccountId"))
    default:
      throw DecodingError.dataCorrupted(
        .init(codingPath: decoder.codingPath, debugDescription: "not a classification: \(type)"))
    }
  }

  /// Writes the tag and the fields.
  func encode(to encoder: any Encoder) throws {
    var container = try TaggedCoding.container(encoder, tag: "type", type)
    switch self {
    case .categorize(let categoryId): try container.encode(categoryId, forKey: "categoryId")
    case .person(let personId): try container.encode(personId, forKey: "personId")
    case .split(let split): try split.encode(to: encoder)
    case .transfer(let toAccountId): try container.encode(toAccountId, forKey: "toAccountId")
    case .income(let incomeAccountId): try container.encode(incomeAccountId, forKey: "incomeAccountId")
    }
  }
}

/// What a rule does (`RuleAction`).
public enum RuleAction: Codable, Hashable, Sendable {
  case classify(Classification)
  /// `{ type: 'tag', projectId }`: additive, combines with another rule.
  case tag(projectId: String)
  case unknown(JSONObject)

  public init(from decoder: any Decoder) throws {
    let type = try TaggedCoding.tag("type", in: decoder)
    if Classification.types.contains(type) {
      self = .classify(try Classification(type: type, from: decoder))
    } else if type == "tag" {
      self = .tag(projectId: try TaggedCoding.container(decoder).decode(String.self, forKey: "projectId"))
    } else {
      self = .unknown(try TaggedCoding.unknown(decoder))
    }
  }

  public func encode(to encoder: any Encoder) throws {
    switch self {
    case .classify(let classification): try classification.encode(to: encoder)
    case .tag(let projectId):
      var container = try TaggedCoding.container(encoder, tag: "type", "tag")
      try container.encode(projectId, forKey: "projectId")
    case .unknown(let object): try TaggedCoding.encodeUnknown(object, to: encoder)
    }
  }
}

/// The deterministic effect of choosing a question's option (`OptionAction`).
public enum OptionAction: Codable, Hashable, Sendable {
  case classify(Classification)
  /// Money in from a one-off sale: Asset sales, never income.
  case assetSale
  case void(reason: String)
  /// Leave as is (e.g. still pending).
  case keep
  /// cancel_ambiguous: void this transaction.
  case voidTransaction(transactionId: String)
  case routeAccount(accountId: String)
  /// `kind` is `bank` or `credit_card`.
  case newAccount(kind: AccountKind, bankCode: String)
  case feeSplit(feeMinor: Int64)
  case noFee
  case acceptStatementAmount
  case confirmSavings(amountMinor: Int64)
  case skipSavings
  /// A numeric input (the counted cash) goes with the answer.
  case cashCount
  /// The UI asks for a custom answer instead ("Something else").
  case somethingElse
  case unknown(JSONObject)

  public init(from decoder: any Decoder) throws {
    let type = try TaggedCoding.tag("type", in: decoder)
    if Classification.types.contains(type) {
      self = .classify(try Classification(type: type, from: decoder))
      return
    }
    let container = try TaggedCoding.container(decoder)
    switch type {
    case "asset_sale": self = .assetSale
    case "void": self = .void(reason: try container.decode(String.self, forKey: "reason"))
    case "keep": self = .keep
    case "void_transaction":
      self = .voidTransaction(transactionId: try container.decode(String.self, forKey: "transactionId"))
    case "route_account": self = .routeAccount(accountId: try container.decode(String.self, forKey: "accountId"))
    case "new_account":
      self = .newAccount(
        kind: try container.decode(AccountKind.self, forKey: "kind"),
        bankCode: try container.decode(String.self, forKey: "bankCode"))
    case "fee_split": self = .feeSplit(feeMinor: try container.decode(Int64.self, forKey: "feeMinor"))
    case "no_fee": self = .noFee
    case "accept_statement_amount": self = .acceptStatementAmount
    case "confirm_savings":
      self = .confirmSavings(amountMinor: try container.decode(Int64.self, forKey: "amountMinor"))
    case "skip_savings": self = .skipSavings
    case "cash_count": self = .cashCount
    case "something_else": self = .somethingElse
    default: self = .unknown(try TaggedCoding.unknown(decoder))
    }
  }

  public func encode(to encoder: any Encoder) throws {
    switch self {
    case .classify(let classification):
      try classification.encode(to: encoder)
    case .assetSale:
      _ = try TaggedCoding.container(encoder, tag: "type", "asset_sale")
    case .void(let reason):
      var container = try TaggedCoding.container(encoder, tag: "type", "void")
      try container.encode(reason, forKey: "reason")
    case .keep:
      _ = try TaggedCoding.container(encoder, tag: "type", "keep")
    case .voidTransaction(let transactionId):
      var container = try TaggedCoding.container(encoder, tag: "type", "void_transaction")
      try container.encode(transactionId, forKey: "transactionId")
    case .routeAccount(let accountId):
      var container = try TaggedCoding.container(encoder, tag: "type", "route_account")
      try container.encode(accountId, forKey: "accountId")
    case .newAccount(let kind, let bankCode):
      var container = try TaggedCoding.container(encoder, tag: "type", "new_account")
      try container.encode(kind, forKey: "kind")
      try container.encode(bankCode, forKey: "bankCode")
    case .feeSplit(let feeMinor):
      var container = try TaggedCoding.container(encoder, tag: "type", "fee_split")
      try container.encode(feeMinor, forKey: "feeMinor")
    case .noFee:
      _ = try TaggedCoding.container(encoder, tag: "type", "no_fee")
    case .acceptStatementAmount:
      _ = try TaggedCoding.container(encoder, tag: "type", "accept_statement_amount")
    case .confirmSavings(let amountMinor):
      var container = try TaggedCoding.container(encoder, tag: "type", "confirm_savings")
      try container.encode(amountMinor, forKey: "amountMinor")
    case .skipSavings:
      _ = try TaggedCoding.container(encoder, tag: "type", "skip_savings")
    case .cashCount:
      _ = try TaggedCoding.container(encoder, tag: "type", "cash_count")
    case .somethingElse:
      _ = try TaggedCoding.container(encoder, tag: "type", "something_else")
    case .unknown(let object):
      try TaggedCoding.encodeUnknown(object, to: encoder)
    }
  }
}

/// A custom answer: a classification, an asset sale, or void (`QuestionAnswer.custom`).
public enum CustomAnswer: Codable, Hashable, Sendable {
  case classify(Classification)
  case assetSale
  case void(reason: String)
  case unknown(JSONObject)

  public init(from decoder: any Decoder) throws {
    let type = try TaggedCoding.tag("type", in: decoder)
    if Classification.types.contains(type) {
      self = .classify(try Classification(type: type, from: decoder))
    } else if type == "asset_sale" {
      self = .assetSale
    } else if type == "void" {
      self = .void(reason: try TaggedCoding.container(decoder).decode(String.self, forKey: "reason"))
    } else {
      self = .unknown(try TaggedCoding.unknown(decoder))
    }
  }

  public func encode(to encoder: any Encoder) throws {
    switch self {
    case .classify(let classification): try classification.encode(to: encoder)
    case .assetSale: _ = try TaggedCoding.container(encoder, tag: "type", "asset_sale")
    case .void(let reason):
      var container = try TaggedCoding.container(encoder, tag: "type", "void")
      try container.encode(reason, forKey: "reason")
    case .unknown(let object): try TaggedCoding.encodeUnknown(object, to: encoder)
    }
  }
}

/// An answer to a question: exactly one of an option of the question or a custom answer
/// (`QuestionAnswer`; the body of `POST /v1/questions/:id/answer`).
public enum QuestionAnswer: Codable, Hashable, Sendable {
  /// `{ optionId, saveAsRule?, cashCountedMinor? }`. `cashCountedMinor` goes with a `cash_count` option.
  case option(id: String, saveAsRule: Bool? = nil, cashCountedMinor: Int64? = nil)
  /// `{ custom, saveAsRule? }`
  case custom(CustomAnswer, saveAsRule: Bool? = nil)

  public init(from decoder: any Decoder) throws {
    let container = try TaggedCoding.container(decoder)
    let hasOption = container.contains("optionId")
    let hasCustom = container.contains("custom")
    guard hasOption != hasCustom else {
      throw DecodingError.dataCorrupted(
        .init(codingPath: decoder.codingPath, debugDescription: "give exactly one of optionId or custom"))
    }
    let saveAsRule = try container.decodeIfPresent(Bool.self, forKey: "saveAsRule")
    if hasOption {
      self = .option(
        id: try container.decode(String.self, forKey: "optionId"),
        saveAsRule: saveAsRule,
        cashCountedMinor: try container.decodeIfPresent(Int64.self, forKey: "cashCountedMinor"))
    } else {
      self = .custom(try container.decode(CustomAnswer.self, forKey: "custom"), saveAsRule: saveAsRule)
    }
  }

  public func encode(to encoder: any Encoder) throws {
    var container = encoder.container(keyedBy: AnyCodingKey.self)
    switch self {
    case .option(let id, let saveAsRule, let cashCountedMinor):
      try container.encode(id, forKey: "optionId")
      try container.encodeIfPresent(saveAsRule, forKey: "saveAsRule")
      try container.encodeIfPresent(cashCountedMinor, forKey: "cashCountedMinor")
    case .custom(let answer, let saveAsRule):
      try container.encode(answer, forKey: "custom")
      try container.encodeIfPresent(saveAsRule, forKey: "saveAsRule")
    }
  }
}
