import Foundation

// Statement import results: packages/server/src/contracts.ts. `HeldReason` and
// `SelfCheckResult.failure` are tagged unions keyed on `kind`.

/// Whether a statement file adds up with itself (`SelfCheckResult`).
public struct SelfCheckResult: Codable, Hashable, Sendable {
  public var ok: Bool
  public var rowsChecked: Int
  public var failure: SelfCheckFailure?

  public init(ok: Bool, rowsChecked: Int, failure: SelfCheckFailure? = nil) {
    self.ok = ok
    self.rowsChecked = rowsChecked
    self.failure = failure
  }
}

/// Where a statement stopped adding up (`SelfCheckResult.failure`, keyed on `kind`).
public enum SelfCheckFailure: Codable, Hashable, Sendable {
  public struct RowBalance: Codable, Hashable, Sendable {
    public var seq: Int
    public var txnDate: String
    public var description: String
    public var expected: Money
    public var printed: Money
    public var difference: Money

    public init(seq: Int, txnDate: String, description: String, expected: Money, printed: Money, difference: Money) {
      self.seq = seq
      self.txnDate = txnDate
      self.description = description
      self.expected = expected
      self.printed = printed
      self.difference = difference
    }
  }

  public struct Closing: Codable, Hashable, Sendable {
    public var expected: Money
    public var printed: Money
    public var difference: Money

    public init(expected: Money, printed: Money, difference: Money) {
      self.expected = expected
      self.printed = printed
      self.difference = difference
    }
  }

  /// `kind: 'row_balance'`: a running balance does not follow from the previous row.
  case rowBalance(RowBalance)
  /// `kind: 'closing'`: the closing balance does not follow from the rows.
  case closing(Closing)
  case unknown(JSONObject)

  public init(from decoder: any Decoder) throws {
    switch try TaggedCoding.tag("kind", in: decoder) {
    case "row_balance": self = .rowBalance(try RowBalance(from: decoder))
    case "closing": self = .closing(try Closing(from: decoder))
    default: self = .unknown(try TaggedCoding.unknown(decoder))
    }
  }

  public func encode(to encoder: any Encoder) throws {
    switch self {
    case .rowBalance(let payload):
      _ = try TaggedCoding.container(encoder, tag: "kind", "row_balance")
      try payload.encode(to: encoder)
    case .closing(let payload):
      _ = try TaggedCoding.container(encoder, tag: "kind", "closing")
      try payload.encode(to: encoder)
    case .unknown(let object):
      try TaggedCoding.encodeUnknown(object, to: encoder)
    }
  }
}

/// Why an import was held, or failed (`HeldReason`, keyed on `kind`). Every variant carries a
/// plain-words `message` to show.
public enum HeldReason: Codable, Hashable, Sendable {
  public struct OpeningMismatch: Codable, Hashable, Sendable {
    public var message: String
    public var statementOpening: Money
    public var ledgerVerifiedBalance: Money
    public var ledgerVerifiedAsOf: String
    public var difference: Money

    public init(
      message: String, statementOpening: Money, ledgerVerifiedBalance: Money, ledgerVerifiedAsOf: String,
      difference: Money
    ) {
      self.message = message
      self.statementOpening = statementOpening
      self.ledgerVerifiedBalance = ledgerVerifiedBalance
      self.ledgerVerifiedAsOf = ledgerVerifiedAsOf
      self.difference = difference
    }
  }

  public struct ClosingMismatch: Codable, Hashable, Sendable {
    public var message: String
    public var statementClosing: Money
    public var ledgerClosing: Money
    public var difference: Money
    public var suspects: [String]

    public init(message: String, statementClosing: Money, ledgerClosing: Money, difference: Money, suspects: [String]) {
      self.message = message
      self.statementClosing = statementClosing
      self.ledgerClosing = ledgerClosing
      self.difference = difference
      self.suspects = suspects
    }
  }

  public struct OlderThanVerified: Codable, Hashable, Sendable {
    public var message: String
    public var verifiedAsOf: String
    public var lastRowDate: String

    public init(message: String, verifiedAsOf: String, lastRowDate: String) {
      self.message = message
      self.verifiedAsOf = verifiedAsOf
      self.lastRowDate = lastRowDate
    }
  }

  public struct BeforeTrackFrom: Codable, Hashable, Sendable {
    public var message: String
    /// The first day nett counts (YYYY-MM-DD).
    public var trackFrom: String
    public var lastRowDate: String

    public init(message: String, trackFrom: String, lastRowDate: String) {
      self.message = message
      self.trackFrom = trackFrom
      self.lastRowDate = lastRowDate
    }
  }

  /// The file does not add up with itself.
  case selfCheckFailed(message: String)
  /// A gap between statements, or with data already verified.
  case openingMismatch(OpeningMismatch)
  case closingMismatch(ClosingMismatch)
  case olderThanVerified(OlderThanVerified)
  /// The statement ends before the first day nett counts: nothing was imported.
  case beforeTrackFrom(BeforeTrackFrom)
  case unknownAccount(message: String, accountRef: String)
  case currencyMismatch(message: String)
  /// Status `failed`: no bank plug-in can read the file.
  case unsupported(message: String)
  case unknown(JSONObject)

  /// The plain-words reason to show (an unknown variant's `message` when it has one).
  public var message: String? {
    switch self {
    case .selfCheckFailed(let message), .unknownAccount(let message, _), .currencyMismatch(let message),
      .unsupported(let message):
      message
    case .openingMismatch(let payload): payload.message
    case .closingMismatch(let payload): payload.message
    case .olderThanVerified(let payload): payload.message
    case .beforeTrackFrom(let payload): payload.message
    case .unknown(let object): object["message"]?.stringValue
    }
  }

  public init(from decoder: any Decoder) throws {
    let container = try TaggedCoding.container(decoder)
    switch try TaggedCoding.tag("kind", in: decoder) {
    case "self_check_failed": self = .selfCheckFailed(message: try container.decode(String.self, forKey: "message"))
    case "opening_mismatch": self = .openingMismatch(try OpeningMismatch(from: decoder))
    case "closing_mismatch": self = .closingMismatch(try ClosingMismatch(from: decoder))
    case "older_than_verified": self = .olderThanVerified(try OlderThanVerified(from: decoder))
    case "before_track_from": self = .beforeTrackFrom(try BeforeTrackFrom(from: decoder))
    case "unknown_account":
      self = .unknownAccount(
        message: try container.decode(String.self, forKey: "message"),
        accountRef: try container.decode(String.self, forKey: "accountRef"))
    case "currency_mismatch": self = .currencyMismatch(message: try container.decode(String.self, forKey: "message"))
    case "unsupported": self = .unsupported(message: try container.decode(String.self, forKey: "message"))
    default: self = .unknown(try TaggedCoding.unknown(decoder))
    }
  }

  public func encode(to encoder: any Encoder) throws {
    switch self {
    case .selfCheckFailed(let message):
      var container = try TaggedCoding.container(encoder, tag: "kind", "self_check_failed")
      try container.encode(message, forKey: "message")
    case .openingMismatch(let payload):
      _ = try TaggedCoding.container(encoder, tag: "kind", "opening_mismatch")
      try payload.encode(to: encoder)
    case .closingMismatch(let payload):
      _ = try TaggedCoding.container(encoder, tag: "kind", "closing_mismatch")
      try payload.encode(to: encoder)
    case .olderThanVerified(let payload):
      _ = try TaggedCoding.container(encoder, tag: "kind", "older_than_verified")
      try payload.encode(to: encoder)
    case .beforeTrackFrom(let payload):
      _ = try TaggedCoding.container(encoder, tag: "kind", "before_track_from")
      try payload.encode(to: encoder)
    case .unknownAccount(let message, let accountRef):
      var container = try TaggedCoding.container(encoder, tag: "kind", "unknown_account")
      try container.encode(message, forKey: "message")
      try container.encode(accountRef, forKey: "accountRef")
    case .currencyMismatch(let message):
      var container = try TaggedCoding.container(encoder, tag: "kind", "currency_mismatch")
      try container.encode(message, forKey: "message")
    case .unsupported(let message):
      var container = try TaggedCoding.container(encoder, tag: "kind", "unsupported")
      try container.encode(message, forKey: "message")
    case .unknown(let object):
      try TaggedCoding.encodeUnknown(object, to: encoder)
    }
  }
}

/// What an import did (`ImportSummary`).
public struct ImportSummary: Codable, Hashable, Sendable {
  public var rows: Int
  /// Rows already imported by an overlapping statement.
  public var skippedDuplicates: Int
  /// Rows dated before the first day nett counts (`profiles.track_from`), left out.
  public var beforeStart: Int
  /// SMS / manual estimates confirmed.
  public var matchedEstimates: Int
  /// Rows with no estimate (missed SMS, fees, interest, tax).
  public var created: Int
  public var feesSplit: Int
  public var feeLines: Int
  public var transfersPaired: Int
  public var refundsLinked: Int
  public var fxReplaced: Int
  public var flaggedNeverPosted: Int
  public var questionsRaised: Int
  /// First import: an opening balance was created.
  public var openingAdjusted: Bool

  public init(
    rows: Int, skippedDuplicates: Int = 0, beforeStart: Int = 0, matchedEstimates: Int = 0, created: Int = 0, feesSplit: Int = 0,
    feeLines: Int = 0, transfersPaired: Int = 0, refundsLinked: Int = 0, fxReplaced: Int = 0,
    flaggedNeverPosted: Int = 0, questionsRaised: Int = 0, openingAdjusted: Bool = false
  ) {
    self.rows = rows
    self.skippedDuplicates = skippedDuplicates
    self.beforeStart = beforeStart
    self.matchedEstimates = matchedEstimates
    self.created = created
    self.feesSplit = feesSplit
    self.feeLines = feeLines
    self.transfersPaired = transfersPaired
    self.refundsLinked = refundsLinked
    self.fxReplaced = fxReplaced
    self.flaggedNeverPosted = flaggedNeverPosted
    self.questionsRaised = questionsRaised
    self.openingAdjusted = openingAdjusted
  }
}

/// The outcome of a statement import (`ImportResult`).
public struct ImportResult: Codable, Hashable, Sendable {
  /// Null only for `duplicate_file` when nothing new was stored.
  public var importId: String?
  public var status: ImportStatus
  public var account: NamedRef?
  public var bankCode: String?
  public var format: String?
  public var periodStart: String?
  public var periodEnd: String?
  public var opening: Money?
  public var closing: Money?
  public var ledgerClosing: Money?
  /// closing − ledgerClosing; zero when reconciled.
  public var difference: Money?
  public var selfCheck: SelfCheckResult?
  public var heldReason: HeldReason?
  public var summary: ImportSummary?
  /// On success: "Verified to the cent up to <date>".
  public var verifiedAsOf: String?
  public var createdAt: Date
  /// `duplicate_file`: the earlier import of the same bytes.
  public var previousImportId: String?

  public init(
    importId: String?, status: ImportStatus, account: NamedRef?, bankCode: String? = nil, format: String? = nil,
    periodStart: String? = nil, periodEnd: String? = nil, opening: Money? = nil, closing: Money? = nil,
    ledgerClosing: Money? = nil, difference: Money? = nil, selfCheck: SelfCheckResult? = nil,
    heldReason: HeldReason? = nil, summary: ImportSummary? = nil, verifiedAsOf: String? = nil, createdAt: Date,
    previousImportId: String? = nil
  ) {
    self.importId = importId
    self.status = status
    self.account = account
    self.bankCode = bankCode
    self.format = format
    self.periodStart = periodStart
    self.periodEnd = periodEnd
    self.opening = opening
    self.closing = closing
    self.ledgerClosing = ledgerClosing
    self.difference = difference
    self.selfCheck = selfCheck
    self.heldReason = heldReason
    self.summary = summary
    self.verifiedAsOf = verifiedAsOf
    self.createdAt = createdAt
    self.previousImportId = previousImportId
  }
}

/// `GET /v1/imports` (`ImportStatusView`): recent imports and where each statement place stands.
public struct ImportStatusView: Codable, Hashable, Sendable {
  public struct AccountStatus: Codable, Hashable, Sendable, Identifiable {
    public var id: String
    public var name: String
    public var verifiedAsOf: String?
    public var estimatedSince: String?
    public var pendingCount: Int

    public init(id: String, name: String, verifiedAsOf: String?, estimatedSince: String?, pendingCount: Int) {
      self.id = id
      self.name = name
      self.verifiedAsOf = verifiedAsOf
      self.estimatedSince = estimatedSince
      self.pendingCount = pendingCount
    }
  }

  /// The first day nett counts: statement rows and SMS before it are left out (nil: everything).
  public var trackFrom: String?
  public var imports: [ImportResult]
  public var accounts: [AccountStatus]

  public init(trackFrom: String? = nil, imports: [ImportResult], accounts: [AccountStatus]) {
    self.trackFrom = trackFrom
    self.imports = imports
    self.accounts = accounts
  }
}

/// `POST /v1/receipts` result (`AttachReceiptResult`).
public struct AttachReceiptResult: Codable, Hashable, Sendable {
  public var originalId: String
  public var transactionId: String
  /// False = attached to an existing transaction.
  public var created: Bool
  /// True = matched an existing card or bank line.
  public var joined: Bool

  public init(originalId: String, transactionId: String, created: Bool, joined: Bool) {
    self.originalId = originalId
    self.transactionId = transactionId
    self.created = created
    self.joined = joined
  }
}
