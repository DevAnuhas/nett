import Foundation

// Transactions: packages/server/src/contracts.ts. Field names and JSON keys are identical.

/// A cursor-paged list (`Page<T>`).
public struct Page<Item: Codable & Hashable & Sendable>: Codable, Hashable, Sendable {
  public var items: [Item]
  /// Pass back as `cursor` for the next page; null on the last page.
  public var nextCursor: String?

  public init(items: [Item], nextCursor: String?) {
    self.items = items
    self.nextCursor = nextCursor
  }
}

/// One ledger line of a transaction (`LineView`).
public struct LineView: Codable, Hashable, Sendable, Identifiable {
  public var id: String
  public var accountId: String
  public var accountName: String
  public var accountKind: AccountKind
  /// + into the place, − out of it.
  public var amount: Money
  public var memo: String?
  public var clearState: ClearState?
  public var clearedOn: String?

  public init(
    id: String, accountId: String, accountName: String, accountKind: AccountKind, amount: Money,
    memo: String? = nil, clearState: ClearState? = nil, clearedOn: String? = nil
  ) {
    self.id = id
    self.accountId = accountId
    self.accountName = accountName
    self.accountKind = accountKind
    self.amount = amount
    self.memo = memo
    self.clearState = clearState
    self.clearedOn = clearedOn
  }
}

/// A row of the timeline (`TransactionListItem`).
public struct TransactionListItem: Codable, Hashable, Sendable, Identifiable {
  public var id: String
  public var kind: TxnKind
  public var state: TxnState
  public var source: TxnSource
  public var purchaseDate: String
  public var postedDate: String?
  public var occurredAt: Date?
  public var description: String
  public var merchant: String?
  /// The money-side place shown in lists (bank, card, cash, wallet), if any.
  public var account: NamedRef?
  /// Signed amount on that place (− out, + in); for nominal-only transactions, the total.
  public var amount: Money
  /// Category / person / transfer target summary, e.g. 'Groceries', 'Kamal owes me'.
  public var counterpartLabel: String
  public var projectId: String?
  /// 0...100.
  public var confidence: Int
  public var hasOpenQuestion: Bool
  /// Foreign-currency estimate as stated in the SMS.
  public var original: Money?

  public init(
    id: String, kind: TxnKind, state: TxnState, source: TxnSource, purchaseDate: String,
    postedDate: String? = nil, occurredAt: Date? = nil, description: String, merchant: String? = nil,
    account: NamedRef?, amount: Money, counterpartLabel: String, projectId: String? = nil,
    confidence: Int, hasOpenQuestion: Bool, original: Money? = nil
  ) {
    self.id = id
    self.kind = kind
    self.state = state
    self.source = source
    self.purchaseDate = purchaseDate
    self.postedDate = postedDate
    self.occurredAt = occurredAt
    self.description = description
    self.merchant = merchant
    self.account = account
    self.amount = amount
    self.counterpartLabel = counterpartLabel
    self.projectId = projectId
    self.confidence = confidence
    self.hasOpenQuestion = hasOpenQuestion
    self.original = original
  }
}

/// `GET /v1/transactions` query (`TransactionFilter`). The live client encodes it as query items
/// (`state` and `kind` as comma lists).
public struct TransactionFilter: Codable, Hashable, Sendable {
  public var accountId: String?
  public var categoryId: String?
  public var personId: String?
  public var projectId: String?
  public var state: [TxnState]?
  public var kind: [TxnKind]?
  public var from: String?
  public var to: String?
  /// Description or merchant contains (case-insensitive).
  public var search: String?
  public var minAbsMinor: Int64?
  /// Default 50, max 200.
  public var limit: Int?
  /// Opaque: `Page.nextCursor` of the previous page.
  public var cursor: String?

  public init(
    accountId: String? = nil, categoryId: String? = nil, personId: String? = nil, projectId: String? = nil,
    state: [TxnState]? = nil, kind: [TxnKind]? = nil, from: String? = nil, to: String? = nil,
    search: String? = nil, minAbsMinor: Int64? = nil, limit: Int? = nil, cursor: String? = nil
  ) {
    self.accountId = accountId
    self.categoryId = categoryId
    self.personId = personId
    self.projectId = projectId
    self.state = state
    self.kind = kind
    self.from = from
    self.to = to
    self.search = search
    self.minAbsMinor = minAbsMinor
    self.limit = limit
    self.cursor = cursor
  }
}

/// One piece of evidence behind a transaction (`EvidenceView`). The payload fields that exist
/// depend on `role`; `content` reads them as one enum.
public struct EvidenceView: Codable, Hashable, Sendable, Identifiable {
  public struct SMS: Codable, Hashable, Sendable {
    public var sender: String
    public var text: String
    public var receivedAt: Date

    public init(sender: String, text: String, receivedAt: Date) {
      self.sender = sender
      self.text = text
      self.receivedAt = receivedAt
    }
  }

  public struct StatementRow: Codable, Hashable, Sendable {
    public var importId: String
    public var fileName: String?
    public var seq: Int
    public var txnDate: String
    public var valueDate: String?
    public var description: String
    public var amount: Money
    public var balance: Money?

    public init(
      importId: String, fileName: String?, seq: Int, txnDate: String, valueDate: String?, description: String,
      amount: Money, balance: Money?
    ) {
      self.importId = importId
      self.fileName = fileName
      self.seq = seq
      self.txnDate = txnDate
      self.valueDate = valueDate
      self.description = description
      self.amount = amount
      self.balance = balance
    }
  }

  public struct Photo: Codable, Hashable, Sendable {
    /// Short-lived signed URL.
    public var url: String
    public var mimeType: String

    public init(url: String, mimeType: String) {
      self.url = url
      self.mimeType = mimeType
    }
  }

  /// What the evidence is, with its payload.
  public enum Content: Hashable, Sendable {
    case sms(SMS)
    case statementRow(StatementRow)
    case receipt(Photo?)
    case manual
    case agent
    /// A role this app version does not know, or a role whose payload is missing.
    case other(EvidenceRole)
  }

  public var id: String
  public var role: EvidenceRole
  public var sms: SMS?
  public var statementRow: StatementRow?
  public var photo: Photo?
  public var note: String?
  public var createdAt: Date

  public init(
    id: String, role: EvidenceRole, sms: SMS? = nil, statementRow: StatementRow? = nil, photo: Photo? = nil,
    note: String? = nil, createdAt: Date
  ) {
    self.id = id
    self.role = role
    self.sms = sms
    self.statementRow = statementRow
    self.photo = photo
    self.note = note
    self.createdAt = createdAt
  }

  public var content: Content {
    switch role {
    case .sms: sms.map(Content.sms) ?? .other(role)
    case .statementRow: statementRow.map(Content.statementRow) ?? .other(role)
    case .receipt: .receipt(photo)
    case .manual: .manual
    case .agent: .agent
    case .unknown: .other(role)
    }
  }
}

/// A link between two transactions (`TransactionDetail.links[]`).
public struct TransactionLink: Codable, Hashable, Sendable {
  public var kind: TransactionLinkKind
  public var direction: TransactionLinkDirection
  public var transactionId: String
  public var description: String

  public init(kind: TransactionLinkKind, direction: TransactionLinkDirection, transactionId: String, description: String) {
    self.kind = kind
    self.direction = direction
    self.transactionId = transactionId
    self.description = description
  }
}

/// A declined or cancelled event on a transaction (`TransactionDetail.events[]`).
public struct TransactionEvent: Codable, Hashable, Sendable {
  public var kind: TransactionEventKind
  public var at: Date?
  public var accountName: String?
  public var text: String

  public init(kind: TransactionEventKind, at: Date?, accountName: String?, text: String) {
    self.kind = kind
    self.at = at
    self.accountName = accountName
    self.text = text
  }
}

/// `{ id, summary }`: the rule that filed something ("Saved as a rule" + Undo).
public struct RuleRef: Codable, Hashable, Sendable, Identifiable {
  public var id: String
  public var summary: String

  public init(id: String, summary: String) {
    self.id = id
    self.summary = summary
  }
}

/// A transaction with its lines and evidence (`TransactionDetail`, which extends
/// `TransactionListItem` in TypeScript; flattened here, `listItem` gives the list row back).
public struct TransactionDetail: Codable, Hashable, Sendable, Identifiable {
  // TransactionListItem
  public var id: String
  public var kind: TxnKind
  public var state: TxnState
  public var source: TxnSource
  public var purchaseDate: String
  public var postedDate: String?
  public var occurredAt: Date?
  public var description: String
  public var merchant: String?
  public var account: NamedRef?
  public var amount: Money
  public var counterpartLabel: String
  public var projectId: String?
  public var confidence: Int
  public var hasOpenQuestion: Bool
  public var original: Money?
  // Detail
  public var lines: [LineView]
  public var evidence: [EvidenceView]
  public var links: [TransactionLink]
  public var events: [TransactionEvent]
  public var rule: RuleRef?
  public var reviewReason: String?
  public var voidReason: String?
  public var note: String?
  /// Exchange rate as integer parts per million.
  public var fxRatePpm: Int64?
  public var questionId: String?

  /// The detail built on a list row (mock data, previews).
  public init(
    _ item: TransactionListItem, lines: [LineView], evidence: [EvidenceView], links: [TransactionLink] = [],
    events: [TransactionEvent] = [], rule: RuleRef? = nil, reviewReason: String? = nil, voidReason: String? = nil,
    note: String? = nil, fxRatePpm: Int64? = nil, questionId: String? = nil
  ) {
    id = item.id
    kind = item.kind
    state = item.state
    source = item.source
    purchaseDate = item.purchaseDate
    postedDate = item.postedDate
    occurredAt = item.occurredAt
    description = item.description
    merchant = item.merchant
    account = item.account
    amount = item.amount
    counterpartLabel = item.counterpartLabel
    projectId = item.projectId
    confidence = item.confidence
    hasOpenQuestion = item.hasOpenQuestion
    original = item.original
    self.lines = lines
    self.evidence = evidence
    self.links = links
    self.events = events
    self.rule = rule
    self.reviewReason = reviewReason
    self.voidReason = voidReason
    self.note = note
    self.fxRatePpm = fxRatePpm
    self.questionId = questionId
  }

  /// The list-row part.
  public var listItem: TransactionListItem {
    TransactionListItem(
      id: id, kind: kind, state: state, source: source, purchaseDate: purchaseDate, postedDate: postedDate,
      occurredAt: occurredAt, description: description, merchant: merchant, account: account, amount: amount,
      counterpartLabel: counterpartLabel, projectId: projectId, confidence: confidence,
      hasOpenQuestion: hasOpenQuestion, original: original)
  }
}

/// `POST /v1/transactions` (`AddTransactionInput`). No `source`: the app API records every entry as
/// `manual` and strips one sent (docs/ios/API.md), so the app never sends it.
public struct AddTransactionInput: Codable, Hashable, Sendable {
  /// Positive; `direction` says which way.
  public var amount: Money
  public var direction: MoneyDirection
  public var description: String
  /// Default today (owner time zone).
  public var date: String?
  /// Default: the cash wallet for `out`; required for `in`.
  public var accountId: String?
  /// Out; default uncategorised (raises a question).
  public var categoryId: String?
  /// In.
  public var incomeAccountId: String?
  /// Money to or from a person (lends, repayments).
  public var personId: String?
  public var split: Split?
  public var projectId: String?
  public var merchant: String?
  public var note: String?

  public init(
    amount: Money, direction: MoneyDirection, description: String, date: String? = nil, accountId: String? = nil,
    categoryId: String? = nil, incomeAccountId: String? = nil, personId: String? = nil, split: Split? = nil,
    projectId: String? = nil, merchant: String? = nil, note: String? = nil
  ) {
    self.amount = amount
    self.direction = direction
    self.description = description
    self.date = date
    self.accountId = accountId
    self.categoryId = categoryId
    self.incomeAccountId = incomeAccountId
    self.personId = personId
    self.split = split
    self.projectId = projectId
    self.merchant = merchant
    self.note = note
  }
}

/// `PATCH /v1/transactions/:id`: `EditTransactionInput` minus `transactionId` (the id is in the
/// path; `NettAPI.editTransaction(id:_:)` takes it separately).
public struct EditTransactionInput: Codable, Hashable, Sendable {
  /// Replace the non-money side (category, person, split, transfer target).
  public var classify: RuleAction?
  /// nil = leave; `.null` = remove the project; `.value(id)` = set.
  public var projectId: Nullable<String>?
  public var description: String?
  /// nil = leave; `.null` = clear the note.
  public var note: Nullable<String>?
  public var saveAsRule: Bool?

  public init(
    classify: RuleAction? = nil, projectId: Nullable<String>? = nil, description: String? = nil,
    note: Nullable<String>? = nil, saveAsRule: Bool? = nil
  ) {
    self.classify = classify
    self.projectId = projectId
    self.description = description
    self.note = note
    self.saveAsRule = saveAsRule
  }
}
