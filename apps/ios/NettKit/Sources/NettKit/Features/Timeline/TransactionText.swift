import Foundation

/// How a transaction's state reads: the tone picks the glyph and colour, the text is the words.
public struct StateLine: Equatable, Sendable {
  public enum Tone: Equatable, Sendable {
    /// Confirmed (by a statement, or final like cash).
    case verified
    /// Not seen on a statement yet.
    case estimated
    /// Something does not add up; a question is open.
    case attention
    /// Void, or a state this app version does not know.
    case neutral
  }

  public var tone: Tone
  public var text: String

  public init(tone: Tone, text: String) {
    self.tone = tone
    self.text = text
  }
}

/// Plain words for the transaction detail sheet and the timeline's state marks, ported from the
/// web (`apps/web/src/lib/timeline/describe.ts`, `lines.ts`, `lib/format/evidence.ts`,
/// `components/timeline/*`). Pure.
public enum TransactionText {
  // MARK: - State

  static let reviewText: [String: String] = [
    "never_posted": "Never reached the statement",
    "cancel_ambiguous": "A cancellation matched more than one purchase",
    "amount_mismatch": "The statement amount differs from the SMS",
    "possible_duplicate": "May be a duplicate",
    "unrouted": "The SMS named an account nett does not know",
  ]

  /// The state in plain words: "Estimated from an SMS", "Confirmed by a statement", "Void: …".
  public static func stateLine(
    state: TxnState, source: TxnSource, reviewReason: String?, voidReason: String?, lines: [LineView]
  ) -> StateLine {
    switch state {
    case .void:
      return StateLine(tone: .neutral, text: "Void: \(voidReason ?? "never happened")")
    case .needsReview:
      return StateLine(tone: .attention, text: reviewReason.flatMap { reviewText[$0] } ?? "Needs a look")
    case .estimated:
      return StateLine(tone: .estimated, text: estimatedText(source))
    case .confirmed:
      let cleared = lines.contains { $0.clearState == .cleared }
      return StateLine(tone: .verified, text: cleared ? "Confirmed by a statement" : "Confirmed")
    case .unknown:
      return StateLine(tone: .neutral, text: "Updated by a newer nett")
    }
  }

  public static func stateLine(for detail: TransactionDetail) -> StateLine {
    stateLine(
      state: detail.state, source: detail.source, reviewReason: detail.reviewReason,
      voidReason: detail.voidReason, lines: detail.lines)
  }

  private static func estimatedText(_ source: TxnSource) -> String {
    switch source {
    case .sms: "Estimated from an SMS"
    case .manual: "Estimated: entered by hand"
    case .agent: "Estimated: added by your agent"
    case .photo: "Estimated: from a receipt photo"
    case .statement, .system, .unknown: "Estimated"
    }
  }

  /// The short state name used by filters and VoiceOver: "Estimated", "Needs a look", ...
  public static func stateName(_ state: TxnState) -> String {
    switch state {
    case .estimated: "Estimated"
    case .confirmed: "Confirmed"
    case .needsReview: "Needs a look"
    case .void: "Void"
    case .unknown: "Updated by a newer nett"
    }
  }

  /// SF Symbol for a state mark: confirmed `=` (the web's verified glyph), estimated a clock with a
  /// question mark, needs a look an exclamation mark, void a crossed circle.
  public static func stateSymbol(_ state: TxnState) -> String {
    switch state {
    case .confirmed: "equal.circle.fill"
    case .estimated: "clock.badge.questionmark"
    case .needsReview: "exclamationmark.circle"
    case .void: "xmark.circle"
    case .unknown: "questionmark.circle"
    }
  }

  /// A kind as a filter option ("Purchases", "ATM withdrawals"). The web has no kind filter; these
  /// names are proposed (docs/ios/notes/money-proposed.md).
  public static func kindName(_ kind: TxnKind) -> String {
    switch kind {
    case .purchase: "Purchases"
    case .refund: "Refunds"
    case .transfer: "Transfers"
    case .atmWithdrawal: "ATM withdrawals"
    case .cashDeposit: "Cash deposits"
    case .income: "Income"
    case .interest: "Interest"
    case .fee: "Fees"
    case .tax: "Tax"
    case .sharedBill: "Shared bills"
    case .settlement: "Settlements"
    case .cashGap: "Cash gaps"
    case .openingBalance: "Opening balances"
    case .assetSale: "Asset sales"
    case .investment: "Investments"
    case .adjustment: "Adjustments"
    case .other: "Other"
    case .unknown(let raw): raw
    }
  }

  // MARK: - Amounts

  /// "Charged as USD 3.50 at Rs 346.00 per USD", or without the rate when it is unknown; nil for
  /// a transaction in the place's own currency.
  public static func charged(original: Money?, fxRatePpm: Int64?, currency: String) -> String? {
    guard let original, original.currency != currency else { return nil }
    let base = "Charged as \(MoneyFormatter.format(original))"
    guard let fxRatePpm, fxRatePpm > 0 else { return base }
    return "\(base) at \(rate(ppm: fxRatePpm, from: original.currency, to: currency))"
  }

  /// "Rs 346.00 per USD" from parts per million, integer maths only.
  public static func rate(ppm: Int64, from: String, to: String) -> String {
    let whole = ppm / 1_000_000
    let cents = (ppm % 1_000_000) / 10_000
    let symbol = to == "LKR" ? "Rs " : "\(to) "
    let centsText = cents < 10 ? "0\(cents)" : "\(cents)"
    return "\(symbol)\(grouped(whole)).\(centsText) per \(from)"
  }

  /// 1234567 -> "1,234,567".
  static func grouped(_ value: Int64) -> String {
    let digits = String(value.magnitude)
    var out = ""
    for (index, character) in digits.enumerated() {
      if index > 0 && (digits.count - index) % 3 == 0 { out.append(",") }
      out.append(character)
    }
    return value < 0 ? "-\(out)" : out
  }

  // MARK: - Evidence

  public static func evidenceLabel(_ role: EvidenceRole) -> String {
    switch role {
    case .sms: "Bank SMS"
    case .statementRow: "Statement row"
    case .receipt: "Receipt"
    case .manual: "Your note"
    case .agent: "From your agent"
    case .unknown: "Evidence"
    }
  }

  /// "received 30 Nov, 2:34 PM"; a statement row shows when it was imported, without a time, so it
  /// cannot be mistaken for the transaction's date.
  public static func evidenceWhen(_ role: EvidenceRole, createdAt: Date, today: LocalDate, timeZone: TimeZone) -> String {
    let day = TimelineText.shortDate(LocalDate(containing: createdAt, in: timeZone), today: today)
    let verb: String
    switch role {
    case .sms: verb = "received"
    case .statementRow: return "imported \(day)"
    case .receipt: verb = "attached"
    case .manual, .agent, .unknown: verb = "added"
    }
    return "\(verb) \(day), \(TimelineText.time(createdAt, timeZone: timeZone))"
  }

  /// The SMS's own time: "30 Nov, 2:34 PM".
  public static func receivedAt(_ date: Date, today: LocalDate, timeZone: TimeZone) -> String {
    "\(TimelineText.shortDate(LocalDate(containing: date, in: timeZone), today: today)), \(TimelineText.time(date, timeZone: timeZone))"
  }

  /// The statement row as label/value pairs: Row, Date, Description, Amount, Balance after.
  public static func statementRowFacts(_ row: EvidenceView.StatementRow, today: LocalDate) -> [(label: String, value: String)] {
    var date = TimelineText.shortDate(row.txnDate, today: today)
    if let valueDate = row.valueDate, valueDate != row.txnDate {
      date += ", effective \(TimelineText.shortDate(valueDate, today: today))"
    }
    var facts: [(label: String, value: String)] = [
      ("Row", row.fileName.map { "\(row.seq) of \($0)" } ?? "\(row.seq)"),
      ("Date", date),
      ("Description", row.description.split(whereSeparator: \.isWhitespace).joined(separator: " ")),
      ("Amount", MoneyFormatter.format(row.amount, sign: .always)),
    ]
    if let balance = row.balance { facts.append(("Balance after", MoneyFormatter.format(balance))) }
    return facts
  }

  // MARK: - Ledger lines

  public static func kindLabel(_ kind: AccountKind) -> String {
    switch kind {
    case .bank: "Bank account"
    case .creditCard: "Card"
    case .cash: "Cash"
    case .wallet: "Wallet"
    case .investment: "Investment"
    case .person: "Person"
    case .income: "Income"
    case .expense: "Category"
    case .equity: "Equity"
    case .clearing: "Clearing"
    case .unknown: "Place"
    }
  }

  /// "Bank account, waiting for the statement", "Card, cleared 30 Nov", "Category".
  public static func lineDetail(_ line: LineView, today: LocalDate) -> String {
    let kind = kindLabel(line.accountKind)
    switch line.clearState {
    case .pending?: return "\(kind), waiting for the statement"
    case .cleared?:
      return line.clearedOn.map { "\(kind), cleared \(TimelineText.shortDate($0, today: today))" } ?? "\(kind), cleared"
    case .opening?: return "\(kind), in the opening balance"
    case .unknown?, nil: return kind
    }
  }

  /// "Balanced to the cent", "Balanced in every currency", or "Off by Rs 25.00" (the database
  /// refuses that, so it should never show).
  public static func balanceLabel(_ lines: [LineView]) -> String {
    var sums: [(currency: String, minor: Int64)] = []
    for line in lines {
      if let index = sums.firstIndex(where: { $0.currency == line.amount.currency }) {
        sums[index].minor += line.amount.minor
      } else {
        sums.append((line.amount.currency, line.amount.minor))
      }
    }
    let off = sums.filter { $0.minor != 0 }
    if off.isEmpty { return sums.count > 1 ? "Balanced in every currency" : "Balanced to the cent" }
    return "Off by " + off.map { MoneyFormatter.format(Money(minor: $0.minor, currency: $0.currency)) }.joined(separator: ", ")
  }

  // MARK: - Links and events

  /// "Refund of", "Fee for", "Settles", "Duplicate of" (both directions read the same, as on the web).
  public static func linkLabel(_ kind: TransactionLinkKind) -> String {
    switch kind {
    case .refundOf: "Refund of"
    case .feeOf: "Fee for"
    case .settles: "Settles"
    case .duplicateOf: "Duplicate of"
    case .unknown: "Related to"
    }
  }

  /// "Declined on ComBank Everyday: Declined at SAMPLE STORE for Rs 1,250.00".
  public static func eventText(_ event: TransactionEvent) -> String {
    let head: String
    switch event.kind {
    case .declined: head = "Declined"
    case .cancelled: head = "Cancelled"
    case .unknown(let raw): head = raw.capitalized
    }
    let place = event.accountName.map { " on \($0)" } ?? ""
    return "\(head)\(place): \(event.text)"
  }

  // MARK: - What can be done

  /// Void ("This never happened") is offered only where the server allows it: not void already,
  /// and no line confirmed by a bank statement (docs/ARCHITECTURE.md §3.4; the server refuses
  /// with a conflict otherwise).
  public static func canVoid(_ detail: TransactionDetail) -> Bool {
    guard detail.state != .void else { return false }
    let statementBacked =
      detail.lines.contains { $0.clearState == .cleared || $0.clearState == .opening }
      || detail.evidence.contains { $0.role == .statementRow }
    return !statementBacked
  }

  // MARK: - Sharing

  /// A plain-text summary for the share sheet: title, amount, date, state, place and category.
  /// No SMS text, account numbers or ids.
  public static func shareSummary(_ detail: TransactionDetail, title: String, today: LocalDate) -> String {
    var lines = [
      title,
      MoneyFormatter.format(detail.amount, sign: .always),
      TimelineText.shortDate(detail.purchaseDate, today: today),
      stateLine(for: detail).text,
    ]
    if let charged = charged(original: detail.original, fxRatePpm: detail.fxRatePpm, currency: detail.amount.currency) {
      lines.insert(charged, at: 2)
    }
    let parts = TimelineText.subtitle(
      title: title, parts: [detail.counterpartLabel, TimelineText.placePart(detail.account, scopedTo: nil)])
    if let parts { lines.append(parts) }
    if let note = detail.note?.trimmingCharacters(in: .whitespacesAndNewlines), !note.isEmpty { lines.append(note) }
    return lines.joined(separator: "\n")
  }
}
