import Foundation
import Testing
@testable import NettKit

/// Builds synthetic transactions for the timeline and detail tests.
enum TimelineFixture {
  static func lkr(_ minor: Int64) -> Money { Money(minor: minor, currency: "LKR") }

  static func line(
    _ name: String, _ kind: AccountKind, _ minor: Int64, clear: ClearState? = nil, clearedOn: String? = nil,
    id: String? = nil
  ) -> LineView {
    LineView(
      id: "line-\(name)-\(minor)", accountId: id ?? "acct-\(name)", accountName: name, accountKind: kind,
      amount: lkr(minor), clearState: clear, clearedOn: clearedOn)
  }

  static func item(
    id: String = "t1", state: TxnState = .estimated, source: TxnSource = .sms, kind: TxnKind = .purchase,
    date: String = "2026-12-01", description: String = "SAMPLE BAKERY COLOMBO 03 LK", merchant: String? = "SAMPLE BAKERY",
    account: NamedRef? = NamedRef(id: "acct-ComBank Everyday", name: "ComBank Everyday"), minor: Int64 = -65_000,
    counterpart: String = "Eating out", question: Bool = false
  ) -> TransactionListItem {
    TransactionListItem(
      id: id, kind: kind, state: state, source: source, purchaseDate: date, description: description,
      merchant: merchant, account: account, amount: lkr(minor), counterpartLabel: counterpart, confidence: 90,
      hasOpenQuestion: question)
  }

  static func detail(
    _ item: TransactionListItem = item(), lines: [LineView]? = nil, evidence: [EvidenceView] = [],
    voidReason: String? = nil, reviewReason: String? = nil
  ) -> TransactionDetail {
    TransactionDetail(
      item,
      lines: lines ?? [
        line("ComBank Everyday", .bank, item.amount.minor, clear: .pending),
        line(item.counterpartLabel, .expense, -item.amount.minor),
      ],
      evidence: evidence, reviewReason: reviewReason, voidReason: voidReason)
  }
}

@Suite("Timeline: the detail sheet's words")
struct TransactionTextTests {
  private let today = LocalDate("2026-12-03")!
  private let colombo = TimeZone(identifier: "Asia/Colombo")!

  private func state(
    _ state: TxnState, source: TxnSource = .sms, review: String? = nil, void: String? = nil, lines: [LineView] = []
  ) -> StateLine {
    TransactionText.stateLine(state: state, source: source, reviewReason: review, voidReason: void, lines: lines)
  }

  @Test("void says why, or that it never happened")
  func void() {
    #expect(state(.void, void: "Cancelled by the bank") == StateLine(tone: .neutral, text: "Void: Cancelled by the bank"))
    #expect(state(.void) == StateLine(tone: .neutral, text: "Void: never happened"))
  }

  @Test("needs a look names the review reason in plain words")
  func needsReview() {
    #expect(state(.needsReview, review: "never_posted").text == "Never reached the statement")
    #expect(state(.needsReview, review: "cancel_ambiguous").text == "A cancellation matched more than one purchase")
    #expect(state(.needsReview, review: "amount_mismatch").text == "The statement amount differs from the SMS")
    #expect(state(.needsReview, review: "possible_duplicate").text == "May be a duplicate")
    #expect(state(.needsReview, review: "unrouted").text == "The SMS named an account Nett does not know")
    #expect(state(.needsReview, review: "something_new") == StateLine(tone: .attention, text: "Needs a look"))
    #expect(state(.needsReview).text == "Needs a look")
  }

  @Test("an estimate says where it came from")
  func estimated() {
    #expect(state(.estimated, source: .sms) == StateLine(tone: .estimated, text: "Estimated from an SMS"))
    #expect(state(.estimated, source: .manual).text == "Estimated: entered by hand")
    #expect(state(.estimated, source: .agent).text == "Estimated: added by your agent")
    #expect(state(.estimated, source: .photo).text == "Estimated: from a receipt photo")
    #expect(state(.estimated, source: .statement).text == "Estimated")
    #expect(state(.estimated, source: .unknown("fax")).text == "Estimated")
  }

  @Test("confirmed says whether a statement confirmed it")
  func confirmed() {
    let cleared = [TimelineFixture.line("ComBank", .bank, -100, clear: .cleared, clearedOn: "2026-11-30")]
    #expect(state(.confirmed, lines: cleared) == StateLine(tone: .verified, text: "Confirmed by a statement"))
    #expect(state(.confirmed, lines: [TimelineFixture.line("Cash", .cash, -100)]).text == "Confirmed")
  }

  @Test("a state from a newer server is neutral, not an error")
  func unknownState() {
    #expect(state(.unknown("archived")).tone == .neutral)
    #expect(TransactionText.stateName(.unknown("archived")) == "Updated by a newer Nett")
  }

  @Test("each state has a short name and a glyph")
  func names() {
    #expect(TxnState.known.map(TransactionText.stateName) == ["Estimated", "Confirmed", "Needs a look", "Void"])
    #expect(Set(TxnState.known.map(TransactionText.stateSymbol)).count == 4)
    #expect(TransactionText.stateSymbol(.estimated) == "clock.badge.questionmark")
  }

  @Test("every kind has a distinct filter name")
  func kindNames() {
    let names = TxnKind.known.map(TransactionText.kindName)
    #expect(Set(names).count == TxnKind.known.count)
    #expect(TransactionText.kindName(.atmWithdrawal) == "ATM withdrawals")
    #expect(TransactionText.kindName(.unknown("loan")) == "loan")
  }

  @Test("a foreign purchase says what it was charged as, and at what rate")
  func charged() {
    let usd = Money(minor: 350, currency: "USD")
    #expect(
      TransactionText.charged(original: usd, fxRatePpm: 346_000_000, currency: "LKR")
        == "Charged as $3.50 at Rs 346.00 per USD")
    #expect(TransactionText.charged(original: usd, fxRatePpm: nil, currency: "LKR") == "Charged as $3.50")
    #expect(TransactionText.charged(original: nil, fxRatePpm: nil, currency: "LKR") == nil)
    #expect(TransactionText.charged(original: TimelineFixture.lkr(100), fxRatePpm: nil, currency: "LKR") == nil)
  }

  @Test("rates use integer maths and group thousands")
  func rates() {
    #expect(TransactionText.rate(ppm: 346_000_000, from: "USD", to: "LKR") == "Rs 346.00 per USD")
    #expect(TransactionText.rate(ppm: 2_345_678_901, from: "GBP", to: "LKR") == "Rs 2,345.67 per GBP")
    #expect(TransactionText.rate(ppm: 3_050_000, from: "LKR", to: "INR") == "INR 3.05 per LKR")
    #expect(TransactionText.grouped(1_234_567) == "1,234,567")
    #expect(TransactionText.grouped(999) == "999")
    #expect(TransactionText.grouped(-1_000) == "-1,000")
  }

  @Test("evidence is labelled, and says when it arrived without passing for the transaction's date")
  func evidence() throws {
    #expect(EvidenceRole.known.map(TransactionText.evidenceLabel) == ["Bank SMS", "Statement row", "Receipt", "Your note", "From your agent"])
    let at = try #require(Instant.parse("2026-11-30T09:04:00Z"))
    let sms = TransactionText.evidenceWhen(.sms, createdAt: at, today: today, timeZone: colombo)
    #expect(sms.replacingOccurrences(of: "\u{202F}", with: " ") == "received 30 Nov, 2:34 PM")
    #expect(TransactionText.evidenceWhen(.statementRow, createdAt: at, today: today, timeZone: colombo) == "imported 30 Nov")
    #expect(TransactionText.evidenceWhen(.receipt, createdAt: at, today: today, timeZone: colombo).hasPrefix("attached 30 Nov, "))
    #expect(TransactionText.evidenceWhen(.agent, createdAt: at, today: today, timeZone: colombo).hasPrefix("added 30 Nov, "))
    // Late evening UTC is the next day in Colombo.
    let late = try #require(Instant.parse("2026-11-30T20:00:00Z"))
    #expect(TransactionText.evidenceWhen(.statementRow, createdAt: late, today: today, timeZone: colombo) == "imported 1 Dec")
  }

  @Test("a statement row reads as a table")
  func statementRow() {
    let row = EvidenceView.StatementRow(
      importId: "i1", fileName: "combank-nov.csv", seq: 12, txnDate: "2026-11-29", valueDate: "2026-11-30",
      description: "SAMPLE   BAKERY\nCOLOMBO", amount: TimelineFixture.lkr(-65_000), balance: TimelineFixture.lkr(1_234_500))
    let facts = TransactionText.statementRowFacts(row, today: today)
    #expect(facts.map(\.label) == ["Row", "Date", "Description", "Amount", "Balance after"])
    #expect(facts.map(\.value) == ["12 of combank-nov.csv", "29 Nov, effective 30 Nov", "SAMPLE BAKERY COLOMBO", "−Rs 650.00", "Rs 12,345.00"])
    var plain = row
    plain.valueDate = "2026-11-29"
    plain.balance = nil
    plain.fileName = nil
    let fewer = TransactionText.statementRowFacts(plain, today: today)
    #expect(fewer.map(\.value) == ["12", "29 Nov", "SAMPLE BAKERY COLOMBO", "−Rs 650.00"])
  }

  @Test("ledger lines name the kind and the clearing state")
  func ledgerLines() {
    #expect(TransactionText.lineDetail(TimelineFixture.line("ComBank", .bank, -1, clear: .pending), today: today) == "Bank account, waiting for the statement")
    #expect(TransactionText.lineDetail(TimelineFixture.line("Card", .creditCard, -1, clear: .cleared, clearedOn: "2026-11-30"), today: today) == "Card, cleared 30 Nov")
    #expect(TransactionText.lineDetail(TimelineFixture.line("Card", .creditCard, -1, clear: .cleared), today: today) == "Card, cleared")
    #expect(TransactionText.lineDetail(TimelineFixture.line("ComBank", .bank, 1, clear: .opening), today: today) == "Bank account, in the opening balance")
    #expect(TransactionText.lineDetail(TimelineFixture.line("Groceries", .expense, 1), today: today) == "Category")
    #expect(AccountKind.known.map(TransactionText.kindLabel) == [
      "Bank account", "Card", "Cash", "Wallet", "Investment", "Person", "Income", "Category", "Equity", "Clearing",
    ])
  }

  @Test("the lines prove they balance")
  func balance() {
    let even = [TimelineFixture.line("ComBank", .bank, -100), TimelineFixture.line("Food", .expense, 100)]
    #expect(TransactionText.balanceLabel(even) == "Balanced to the cent")
    let usd = Money(minor: 5, currency: "USD")
    let twoCurrencies = even + [
      LineView(id: "u1", accountId: "u", accountName: "FX", accountKind: .clearing, amount: usd),
      LineView(id: "u2", accountId: "v", accountName: "FX2", accountKind: .clearing, amount: usd.negated),
    ]
    #expect(TransactionText.balanceLabel(twoCurrencies) == "Balanced in every currency")
    let off = [TimelineFixture.line("ComBank", .bank, -100), TimelineFixture.line("Food", .expense, 75)]
    #expect(TransactionText.balanceLabel(off) == "Off by −Rs 0.25")
  }

  @Test("links and events read in plain words")
  func linksAndEvents() {
    #expect(TransactionLinkKind.known.map(TransactionText.linkLabel) == ["Refund of", "Fee for", "Settles", "Duplicate of"])
    let declined = TransactionEvent(kind: .declined, at: nil, accountName: "ComBank Everyday", text: "Declined at SAMPLE STORE for Rs 1,250.00")
    #expect(TransactionText.eventText(declined) == "Declined on ComBank Everyday: Declined at SAMPLE STORE for Rs 1,250.00")
    let cancelled = TransactionEvent(kind: .cancelled, at: nil, accountName: nil, text: "Cancelled at the merchant")
    #expect(TransactionText.eventText(cancelled) == "Cancelled: Cancelled at the merchant")
  }

  @Test("void is offered only where the server allows it")
  func canVoid() {
    let pending = TimelineFixture.detail()
    #expect(TransactionText.canVoid(pending))
    var void = pending
    void.state = .void
    #expect(!TransactionText.canVoid(void))
    let cleared = TimelineFixture.detail(lines: [
      TimelineFixture.line("ComBank", .bank, -65_000, clear: .cleared, clearedOn: "2026-12-01"),
      TimelineFixture.line("Eating out", .expense, 65_000),
    ])
    #expect(!TransactionText.canVoid(cleared))
    let opening = TimelineFixture.detail(lines: [
      TimelineFixture.line("ComBank", .bank, 65_000, clear: .opening),
      TimelineFixture.line("Opening balances", .equity, -65_000),
    ])
    #expect(!TransactionText.canVoid(opening))
    let row = EvidenceView(
      id: "e1", role: .statementRow,
      statementRow: .init(importId: "i", fileName: nil, seq: 1, txnDate: "2026-12-01", valueDate: nil, description: "X", amount: TimelineFixture.lkr(-1), balance: nil),
      createdAt: Date(timeIntervalSince1970: 0))
    #expect(!TransactionText.canVoid(TimelineFixture.detail(evidence: [row])))
  }

  @Test("the share summary says what it was, without SMS text or numbers")
  func shareSummary() {
    var detail = TimelineFixture.detail(
      evidence: [EvidenceView(id: "s", role: .sms, sms: .init(sender: "COMBANK", text: "Purchase 000000", receivedAt: Date()), createdAt: Date())])
    detail.note = "  with Ama "
    let text = TransactionText.shareSummary(detail, title: "SAMPLE BAKERY", today: today)
    #expect(text == "SAMPLE BAKERY\n−Rs 650.00\n1 Dec\nEstimated from an SMS\nEating out, ComBank Everyday\nwith Ama")
    #expect(!text.contains("000000") && !text.contains("COMBANK"))
  }

  @Test("the share summary of a foreign purchase includes what it was charged as")
  func shareSummaryFX() {
    var detail = TimelineFixture.detail()
    detail.original = Money(minor: 350, currency: "USD")
    detail.fxRatePpm = 346_000_000
    let lines = TransactionText.shareSummary(detail, title: "EXAMPLEHOST.COM", today: today).split(separator: "\n")
    #expect(lines[2] == "Charged as $3.50 at Rs 346.00 per USD")
  }
}
