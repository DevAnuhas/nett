import Foundation
import Testing
@testable import NettKit

@Suite("Home: account groups, figures and freshness chips")
struct HomeAccountsTests {
  private let today = Today.day("2026-12-04")

  private func cash(lastCounted: String?) -> AccountSummary {
    AccountSummary(
      id: "a1000000-0000-4000-8000-000000000003", kind: .cash, name: "Cash", currency: "LKR",
      systemRole: .cashWallet, isSpendable: true, balances: [Today.lkr(450_000)], lastCountedOn: lastCounted)
  }

  private func investment(id: String, minor: Int64, valueAsOf: String?) -> AccountSummary {
    AccountSummary(
      id: id, kind: .investment, name: "Sample fund", currency: "LKR", isSpendable: false,
      balances: [Today.lkr(minor)], valueAsOf: valueAsOf)
  }

  private func holding(_ accountId: String, _ kind: HoldingKind, value: Int64, maturity: String? = nil) -> HoldingView {
    HoldingView(
      id: UUID().uuidString.lowercased(), accountId: accountId, kind: kind, name: "Holding", value: Today.lkr(value),
      costBasis: Today.lkr(value - 1_000), gain: Today.lkr(1_000), priceAsOf: nil, priceStale: false,
      maturityDate: maturity, daysToMaturity: nil, detail: "Synthetic")
  }

  // MARK: Groups

  @Test("everyday and savings in server order; totals add up what the rows show; unknown balances left out, and said so")
  func groups() {
    let card = AccountSummary(
      id: "a1000000-0000-4000-8000-000000000005", kind: .creditCard, name: "Sample card", currency: "LKR",
      isSpendable: true, balances: [Today.lkr(-300_000)],
      verification: AccountVerification(
        verifiedAsOf: "2026-12-01", verifiedBalance: Today.lkr(-300_000), pendingCount: 0, estimatedSince: nil,
        balanceKnown: true))
    let smsOnly = Today.bank(
      id: "a1000000-0000-4000-8000-000000000002", name: "SMS only", minor: -45_200, verifiedAsOf: nil,
      estimatedSince: "2026-11-13", known: false)
    let accounts = [
      Today.bank(minor: 1_000_000), smsOnly, card, cash(lastCounted: "2026-12-01"),
      investment(id: "a1000000-0000-4000-8000-000000000009", minor: 5_000_000, valueAsOf: "2026-12-01"),
    ]
    let groups = HomeAccounts.groups(accounts, investments: [:], today: today)
    #expect(groups.map(\.key) == [.everyday, .savings])
    #expect(groups.map(\.title) == ["Everyday", "Savings & investments"])
    #expect(groups[0].rows.map(\.name) == ["Sample bank", "SMS only", "Sample card", "Cash"])
    // 1,000,000 − 300,000 + 450,000; the SMS-only place is not in the total.
    #expect(groups[0].totals == [Today.lkr(1_150_000)])
    #expect(groups[0].leftOut == 1)
    #expect(groups[0].notCountedText == "1 account not counted")
    #expect(groups[1].totals == [Today.lkr(5_000_000)] && groups[1].notCountedText == nil)
  }

  @Test("a row says what kind of place it is, so the cash wallet can show its own icon")
  func rowKind() {
    #expect(HomeAccounts.row(cash(lastCounted: nil), investment: nil, today: today).kind == .cash)
    let fund = investment(id: "a1000000-0000-4000-8000-000000000004", minor: 100_000, valueAsOf: nil)
    #expect(HomeAccounts.row(fund, investment: nil, today: today).kind == .investment)
  }

  @Test("empty groups and archived places are left out; several not counted say so in the plural")
  func groupsEdges() {
    var archived = Today.bank(id: "a1000000-0000-4000-8000-000000000011", name: "Old")
    archived.archived = true
    let unknownA = Today.bank(id: "a1000000-0000-4000-8000-000000000021", verifiedAsOf: nil, known: false)
    let unknownB = Today.bank(id: "a1000000-0000-4000-8000-000000000022", verifiedAsOf: nil, known: false)
    let groups = HomeAccounts.groups([archived, unknownA, unknownB], investments: [:], today: today)
    #expect(groups.map(\.key) == [.everyday])
    #expect(groups[0].rows.count == 2 && groups[0].totals.isEmpty)
    #expect(groups[0].notCountedText == "2 accounts not counted")
    #expect(HomeAccounts.groups([], investments: [:], today: today).isEmpty)
  }

  @Test("totals keep currencies apart, sorted by code")
  func multiCurrency() {
    var usd = Today.bank(id: "a1000000-0000-4000-8000-000000000031", minor: 2_500)
    usd.balances = [Money(minor: 2_500, currency: "USD")]
    let groups = HomeAccounts.groups([usd, Today.bank(minor: 100)], investments: [:], today: today)
    #expect(groups[0].totals == [Today.lkr(100), Money(minor: 2_500, currency: "USD")])
  }

  // MARK: Investments (D-038)

  @Test("an investment shows its holdings' value, labelled and dated by the dating kind")
  func investmentValue() throws {
    let fundId = "a1000000-0000-4000-8000-000000000009"
    let summaries = InvestmentSummary.byPlace([
      holding(fundId, .mmf, value: 5_500_000), holding(fundId, .fixedDeposit, value: 1_000_000, maturity: "2027-03-01"),
    ])
    let summary = try #require(summaries[fundId])
    #expect(summary.value == [Today.lkr(6_500_000)])
    #expect(summary.label == "Holdings" && summary.holdingKind == .mmf && summary.maturesOn == "2027-03-01")

    let groups = HomeAccounts.groups(
      [investment(id: fundId, minor: 5_000_000, valueAsOf: "2026-12-02")], investments: summaries, today: today)
    #expect(groups[0].totals == [Today.lkr(6_500_000)])
    #expect(groups[0].rows[0].figure == .balance([Today.lkr(6_500_000)], estimated: false))
    #expect(groups[0].rows[0].detail == "Holdings")
    #expect(groups[0].rows[0].chips == [FreshnessChip(.neutral, "Price as of 2 Dec")])
  }

  @Test("without holdings an investment falls back to its ledger figure")
  func investmentFallback() {
    let row = HomeAccounts.row(
      investment(id: "a1000000-0000-4000-8000-000000000009", minor: 5_000_000, valueAsOf: "2026-11-20"),
      investment: nil, today: today)
    #expect(row.figure == .balance([Today.lkr(5_000_000)], estimated: false))
    #expect(row.detail == "Investment")
    #expect(row.chips == [FreshnessChip(.stale, "Value as of 20 Nov")])
  }

  @Test("a fixed deposit is dated by its terms: accrued to today, and when it matures")
  func fixedDeposit() {
    let id = "a1000000-0000-4000-8000-000000000010"
    let summaries = InvestmentSummary.byPlace([holding(id, .fixedDeposit, value: 10_185_000, maturity: "2027-06-01")])
    let row = HomeAccounts.row(investment(id: id, minor: 10_000_000, valueAsOf: "2026-12-02"), investment: summaries[id], today: today)
    #expect(row.chips == [FreshnessChip(.neutral, "Accrued to today"), FreshnessChip(.neutral, "Matures 1 Jun 2027")])
    #expect(row.detail == "Fixed deposit")
    let matured = HomeAccounts.accrued("2026-12-01", today: today)
    #expect(matured.last == FreshnessChip(.neutral, "Matured 1 Dec"))
    #expect(HomeAccounts.accrued(nil, today: today).last == FreshnessChip(.neutral, "Maturity date unavailable"))
  }

  // MARK: Figures

  @Test("a place known only from SMS shows its movement since tracking began, never a balance")
  func movement() {
    let row = HomeAccounts.row(
      Today.bank(minor: -45_200, verifiedAsOf: nil, estimatedSince: "2026-11-13", known: false), investment: nil,
      today: today)
    #expect(row.figure == .movement([Today.lkr(-45_200)], since: "since 13 Nov"))
    #expect(!row.figure.isBalanceKnown && row.figure.knownBalances == nil)
    #expect(row.offersImport)
    let nothing = HomeAccounts.row(Today.bank(verifiedAsOf: nil, known: false), investment: nil, today: today)
    #expect(nothing.figure == .nothingTracked)
    #expect(!nothing.figure.isBalanceKnown && nothing.offersImport)
  }

  @Test("Balance unknown says it once: no No statement yet chip beside it (owner, 9 Dec 2026)")
  func unknownBalanceChips() {
    let sms = HomeAccounts.row(
      Today.bank(minor: -45_200, verifiedAsOf: nil, estimatedSince: "2026-11-13", known: false), investment: nil,
      today: today)
    #expect(sms.chips.isEmpty)
    let nothing = HomeAccounts.row(Today.bank(verifiedAsOf: nil, known: false), investment: nil, today: today)
    #expect(nothing.chips.isEmpty)
    // A typed starting balance is a balance without a statement: its chip stays.
    let typedStart = HomeAccounts.row(Today.bank(verifiedAsOf: nil, known: true), investment: nil, today: today)
    #expect(typedStart.chips == [FreshnessChip(.unverified, "No statement yet")])
    // Other freshness chips stay as they were, even on a place whose balance is unknown.
    let drifted = HomeAccounts.row(
      Today.bank(verifiedAsOf: "2026-11-20", estimatedSince: "2026-11-21", known: false), investment: nil, today: today)
    #expect(drifted.figure == .movement([Today.lkr(1_000_000)], since: "since 21 Nov"))
    #expect(drifted.chips == [FreshnessChip(.stale, "Verified to 20 Nov")])
  }

  @Test("the figure slot: the balances when known, else Balance unknown (proposed wording kept in one place)")
  func figureSlot() {
    #expect(PlaceFigure.unknownBalanceLabel == "Balance unknown")
    #expect(PlaceFigure.nothingTrackedLabel == "Nothing tracked yet")
    #expect(HomeAccountRow.importLabel == "Import a statement")
    let balances = [Today.lkr(100), Money(minor: 350, currency: "USD")]
    #expect(PlaceFigure.balance(balances, estimated: true).knownBalances == balances)
    #expect(PlaceFigure.balance([], estimated: false).isBalanceKnown)
    #expect(PlaceFigure.movement([Today.lkr(-1)], since: "since 1 Dec").knownBalances == nil)
    #expect(!PlaceFigure.nothingTracked.isBalanceKnown)
  }

  @Test(
    "VoiceOver hears the figure in words, and an unknown balance as unknown before its movement",
    arguments: [
      (.balance([Today.lkr(14_250_050)], estimated: false), "142,500 rupees and 50 cents"),
      (.balance([Today.lkr(14_250_050)], estimated: true), "142,500 rupees and 50 cents, estimated"),
      (.balance([Today.lkr(100), Money(minor: 350, currency: "USD")], estimated: false), "1 rupee, 3 dollars and 50 cents"),
      (.movement([Today.lkr(-1_728_780)], since: "since 4 Dec"), "Balance unknown, minus 17,287 rupees and 80 cents since 4 Dec"),
      (.movement([Today.lkr(250_000)], since: "since 4 Dec"), "Balance unknown, plus 2,500 rupees since 4 Dec"),
      (.movement([], since: "since 4 Dec"), "Balance unknown, nothing tracked yet"),
      (.nothingTracked, "Balance unknown, nothing tracked yet"),
    ] as [(PlaceFigure, String)])
  func spokenFigure(figure: PlaceFigure, spoken: String) {
    #expect(figure.spoken == spoken)
  }

  @Test("a row's VoiceOver value: the figure, what the place is, then its chips")
  func spokenValue() {
    let verified = HomeAccounts.row(Today.bank(), investment: nil, today: today)
    #expect(verified.spokenValue == "10,000 rupees, Bank account ••0001, Verified to 1 Dec")
    let sms = HomeAccounts.row(
      Today.bank(minor: -45_200, verifiedAsOf: nil, estimatedSince: "2026-11-13", known: false), investment: nil,
      today: today)
    #expect(sms.spokenValue == "Balance unknown, minus 452 rupees since 13 Nov, Bank account ••0001")
    #expect(HomeAccounts.row(cash(lastCounted: nil), investment: nil, today: today).spokenValue == "4,500 rupees")
  }

  @Test("the header says how many places the total leaves out; none, one, several", arguments: [
    (0, nil), (-1, nil), (1, "1 account not counted"), (2, "2 accounts not counted"), (12, "12 accounts not counted"),
  ] as [(Int, String?)])
  func notCounted(leftOut: Int, text: String?) {
    let group = HomeAccountGroup(key: .everyday, title: "Everyday", rows: [], totals: [], leftOut: leftOut)
    #expect(group.notCountedText == text)
  }

  @Test("a balance with pending lines, or never reconciled, is estimated")
  func estimated() {
    let pending = HomeAccounts.row(Today.bank(pending: 2, estimatedSince: "2026-12-02"), investment: nil, today: today)
    #expect(pending.figure == .balance([Today.lkr(1_000_000)], estimated: true))
    #expect(
      pending.chips == [FreshnessChip(.verified, "Verified to 1 Dec"), FreshnessChip(.estimated, "Estimated since 2 Dec")])
    let typedStart = HomeAccounts.row(Today.bank(verifiedAsOf: nil, known: true), investment: nil, today: today)
    #expect(typedStart.figure == .balance([Today.lkr(1_000_000)], estimated: true))
    #expect(!typedStart.offersImport)
    let counted = HomeAccounts.row(Today.bank(pending: 3, estimatedSince: nil), investment: nil, today: today)
    #expect(counted.chips.last == FreshnessChip(.estimated, "3 estimates"))
    let one = HomeAccounts.row(Today.bank(pending: 1, estimatedSince: nil), investment: nil, today: today)
    #expect(one.chips.last == FreshnessChip(.estimated, "1 estimate"))
  }

  // MARK: Freshness (D-040)

  @Test("Verified to turns amber after 7 days")
  func verifiedStale() {
    let fresh = HomeAccounts.row(Today.bank(verifiedAsOf: "2026-11-27"), investment: nil, today: today)
    #expect(fresh.chips == [FreshnessChip(.verified, "Verified to 27 Nov")])
    let stale = HomeAccounts.row(Today.bank(verifiedAsOf: "2026-11-26"), investment: nil, today: today)
    #expect(stale.chips == [FreshnessChip(.stale, "Verified to 26 Nov")])
  }

  @Test("cash says when it was counted, amber after 7 days", arguments: [
    ("2026-12-04", FreshnessChip(.verified, "Counted today")),
    ("2026-12-03", FreshnessChip(.verified, "Counted yesterday")),
    ("2026-12-01", FreshnessChip(.verified, "Counted 3 days ago")),
    ("2026-11-25", FreshnessChip(.stale, "Counted 9 days ago")),
  ])
  func counted(on: String, chip: FreshnessChip) {
    #expect(HomeAccounts.chips(cash(lastCounted: on), investment: nil, today: today) == [chip])
  }

  @Test("never counted cash, and wallets, carry no chip; a wallet reads as Wallet")
  func noChip() {
    #expect(HomeAccounts.chips(cash(lastCounted: nil), investment: nil, today: today).isEmpty)
    let wallet = AccountSummary(
      id: "a1000000-0000-4000-8000-000000000006", kind: .wallet, name: "Genie", currency: "LKR", bankCode: "genie",
      isSpendable: true, balances: [Today.lkr(125_000)])
    let row = HomeAccounts.row(wallet, investment: nil, today: today)
    #expect(row.chips.isEmpty && row.detail == "Wallet" && row.bankCode == "genie")
  }

  @Test("the detail line names the kind and the masked number, and never repeats the name")
  func detail() {
    #expect(HomeAccounts.row(Today.bank(), investment: nil, today: today).detail == "Bank account ••0001")
    #expect(HomeAccounts.row(cash(lastCounted: nil), investment: nil, today: today).detail == nil)
  }
}

@Suite("Home: this cycle at a glance")
struct CycleSummaryTests {
  private let today = Today.day("2026-12-04")

  private func group(_ key: String, _ total: Int64, cap: Int64? = nil) -> SpendingReport.Group {
    SpendingReport.Group(key: key, label: key.capitalized, total: Today.lkr(total), count: 1, cap: cap.map(Today.lkr))
  }

  private func report(_ groups: [SpendingReport.Group]) -> SpendingReport {
    SpendingReport(
      from: "2026-11-26", to: "2026-12-04", currency: "LKR",
      total: Today.lkr(groups.reduce(0) { $0 + $1.total.minor }), groups: groups)
  }

  @Test("largest four first, ties in the server's order, the rest counted; nothing spent is skipped")
  func rows() {
    let summary = CycleSummary.make(
      report([group("a", 100), group("b", 500), group("c", 500), group("d", 0), group("e", 50), group("f", 900)]),
      cycle: Today.cycle(), today: today)
    #expect(summary.rows.map(\.id) == ["f", "b", "c", "a"])
    #expect(summary.more == 1 && summary.moreText == "1 more category in the timeline")
    #expect(summary.since == "Since 26 Nov")
    #expect(summary.spent == Today.lkr(2_050))
  }

  @Test("only capped categories get a bar: within, exactly at, and over the cap")
  func caps() {
    let summary = CycleSummary.make(
      report([group("under", 1_500_000, cap: 2_000_000), group("at", 1_000, cap: 1_000), group("over", 3_000, cap: 2_000), group("none", 10)]),
      cycle: nil, today: today)
    let caps = Dictionary(uniqueKeysWithValues: summary.rows.map { ($0.id, $0.cap) })
    #expect(caps["under"]??.percent == 75 && caps["under"]??.over == false)
    #expect(caps["under"]??.text == "Of a Rs 20,000.00 cap")
    #expect(caps["at"]??.percent == 100 && caps["at"]??.over == false)
    #expect(caps["over"]??.percent == 100 && caps["over"]??.over == true)
    #expect(caps["over"]??.text == "Over the Rs 20.00 cap")
    #expect(caps["none"]! == nil)
    #expect(summary.remaining == nil && summary.moreText == nil)
  }

  @Test("a zero cap is no cap; percentages floor without floating point")
  func capEdges() {
    #expect(CycleSummary.cap(group("z", 100, cap: 0)) == nil)
    #expect(CycleSummary.percent(1, of: 3) == 33)
    #expect(CycleSummary.percent(2, of: 3) == 66)
    #expect(CycleSummary.percent(0, of: 3) == 0)
    #expect(CycleSummary.percent(9_007_199_254_740_990, of: 9_007_199_254_740_991) == 99)
  }

  @Test("what is left comes from the cycle and never goes below zero")
  func remaining() {
    let left = CycleSummary.make(report([]), cycle: Today.cycle(remaining: 14_649_300), today: today)
    #expect(left.remaining == Today.lkr(14_649_300))
    #expect(left.rows.isEmpty && left.more == 0)
    let over = CycleSummary.make(report([]), cycle: Today.cycle(remaining: -50_000), today: today)
    #expect(over.remaining == Today.lkr(0))
  }
}
