import Foundation
import Testing
@testable import NettKit

@Suite("Accounts: labels, verification and freshness chips (D-038, D-040)")
struct AccountWordingTests {
  private let today = LocalDate("2026-12-04")!
  private let lkr = { (minor: Int64) in Money(minor: minor, currency: "LKR") }

  private func place(
    _ kind: AccountKind, verification: AccountVerification? = nil, lastCountedOn: String? = nil,
    valueAsOf: String? = nil, number: String? = nil
  ) -> AccountSummary {
    AccountSummary(
      id: "p", kind: kind, name: "Place", currency: "LKR", numberMasked: number, isSpendable: true,
      balances: [lkr(100)], verification: verification, lastCountedOn: lastCountedOn, valueAsOf: valueAsOf)
  }

  private func verification(
    asOf: String? = "2026-12-01", pending: Int = 0, since: String? = nil, known: Bool = true
  ) -> AccountVerification {
    AccountVerification(
      verifiedAsOf: asOf, verifiedBalance: nil, pendingCount: pending, estimatedSince: since, balanceKnown: known)
  }

  @Test("detail lines name the kind and the masked number")
  func details() {
    #expect(AccountWording.detail(kind: .bank, numberMasked: "••0001") == "Bank account ••0001")
    #expect(AccountWording.detail(kind: .creditCard, numberMasked: "••4821") == "Card ••4821")
    #expect(AccountWording.detail(kind: .cash, numberMasked: nil) == "Cash")
    #expect(AccountWording.detail(kind: .wallet, numberMasked: "") == "Wallet")
    #expect(AccountWording.detail(kind: .person, numberMasked: "x") == "x")
    #expect(AccountWording.kindLabel(.investment) == "Investment")
  }

  @Test("a balance is known for cash and wallets, and for statement places that say so")
  func knownBalances() {
    #expect(AccountWording.balanceIsKnown(place(.cash)))
    #expect(AccountWording.balanceIsKnown(place(.bank, verification: verification())))
    #expect(!AccountWording.balanceIsKnown(place(.bank, verification: verification(asOf: nil, known: false))))
    #expect(AccountWording.balanceIsEstimated(place(.bank, verification: verification(pending: 2))))
    #expect(AccountWording.balanceIsEstimated(place(.bank, verification: verification(asOf: nil))))
    #expect(!AccountWording.balanceIsEstimated(place(.bank, verification: verification())))
    #expect(!AccountWording.balanceIsEstimated(place(.cash)))
  }

  @Test("verification lines: verified to the cent, estimated since, SMS-only movement")
  func verificationLines() {
    #expect(
      AccountWording.verificationLines(verification(asOf: "2026-11-28", pending: 3, since: "2026-11-30"), today: today)
        == ["Verified to the cent up to 28 Nov", "Estimated since 30 Nov: 3 payments not on a statement yet"])
    #expect(
      AccountWording.verificationLines(verification(pending: 1), today: today)
        == ["Verified to the cent up to 1 Dec", "1 payment not on a statement yet"])
    #expect(
      AccountWording.verificationLines(verification(asOf: nil, since: "2026-11-03", known: false), today: today)
        == ["No statement yet", "Known only from SMS: the figure is the movement since 3 Nov, not a balance."])
    #expect(
      AccountWording.verificationLines(verification(asOf: nil, known: false), today: today)
        == ["No statement yet", "Nothing tracked yet."])
  }

  @Test("statement chips: verified, stale after 7 days, no statement, estimated since")
  func verificationChips() {
    let fresh = PlaceFreshness.chips(for: place(.bank, verification: verification(asOf: "2026-11-27")), today: today)
    #expect(fresh == [PlaceFreshnessChip(.verified, "Verified to 27 Nov")])
    let old = PlaceFreshness.chips(for: place(.bank, verification: verification(asOf: "2026-11-26")), today: today)
    #expect(old == [PlaceFreshnessChip(.stale, "Verified to 26 Nov")])
    let none = PlaceFreshness.chips(for: place(.bank, verification: verification(asOf: nil)), today: today)
    #expect(none == [PlaceFreshnessChip(.unverified, "No statement yet")])
    let pending = PlaceFreshness.chips(
      for: place(.creditCard, verification: verification(pending: 2, since: "2026-12-02")), today: today)
    #expect(pending.last == PlaceFreshnessChip(.estimated, "Estimated since 2 Dec"))
    let counted = PlaceFreshness.chips(for: place(.bank, verification: verification(pending: 2)), today: today)
    #expect(counted.last == PlaceFreshnessChip(.estimated, "2 estimates"))
    // Known only from SMS: the movement line says since when, so no second date.
    let smsOnly = PlaceFreshness.chips(
      for: place(.bank, verification: verification(asOf: nil, pending: 4, since: "2026-11-20", known: false)),
      today: today)
    #expect(smsOnly == [PlaceFreshnessChip(.unverified, "No statement yet")])
  }

  @Test("cash chips count the days since the last count", arguments: [
    ("2026-12-04", PlaceFreshnessChip(.verified, "Counted today")),
    ("2026-12-03", PlaceFreshnessChip(.verified, "Counted yesterday")),
    ("2026-11-27", PlaceFreshnessChip(.verified, "Counted 7 days ago")),
    ("2026-11-25", PlaceFreshnessChip(.stale, "Counted 9 days ago")),
  ])
  func cashChips(on: String, expected: PlaceFreshnessChip) {
    #expect(PlaceFreshness.chips(for: place(.cash, lastCountedOn: on), today: today) == [expected])
  }

  @Test("cash never counted and other kinds have no chip")
  func noChips() {
    #expect(PlaceFreshness.chips(for: place(.cash), today: today).isEmpty)
    #expect(PlaceFreshness.chips(for: place(.wallet), today: today).isEmpty)
    #expect(PlaceFreshness.chips(for: place(.investment), today: today).isEmpty)
  }

  @Test("investment chips: a price for funds, a value for assets, accrual for deposits")
  func investmentChips() {
    let fund = PlaceInvestment(value: [lkr(1)], holdingKind: .mmf, label: "Money market fund", maturesOn: nil)
    #expect(
      PlaceFreshness.chips(for: place(.investment, valueAsOf: "2026-11-20"), investment: fund, today: today)
        == [PlaceFreshnessChip(.stale, "Price as of 20 Nov")])
    #expect(
      PlaceFreshness.chips(for: place(.investment, valueAsOf: "2026-12-01"), today: today)
        == [PlaceFreshnessChip(.neutral, "Value as of 1 Dec")])
    let deposit = PlaceInvestment(value: [lkr(1)], holdingKind: .fixedDeposit, label: "Fixed deposit", maturesOn: "2027-06-01")
    #expect(
      PlaceFreshness.chips(for: place(.investment, valueAsOf: "2026-12-01"), investment: deposit, today: today)
        == [PlaceFreshnessChip(.neutral, "Accrued to today"), PlaceFreshnessChip(.neutral, "Matures 1 Jun 2027")])
    let matured = PlaceInvestment(value: [lkr(1)], holdingKind: .fixedDeposit, label: "Fixed deposit", maturesOn: "2026-11-01")
    #expect(PlaceFreshness.chips(for: place(.investment), investment: matured, today: today).last?.label == "Matured 1 Nov")
    let unknown = PlaceInvestment(value: [lkr(1)], holdingKind: .fixedDeposit, label: "Fixed deposit", maturesOn: nil)
    #expect(
      PlaceFreshness.chips(for: place(.investment), investment: unknown, today: today).last?.label
        == "Maturity date unavailable")
  }

  @Test("holdings sum per place and currency; the dating kind and label follow the web")
  func investmentsByPlace() {
    func holding(_ id: String, _ place: String, _ kind: HoldingKind, _ value: Money, maturity: String? = nil) -> HoldingView {
      HoldingView(
        id: id, accountId: place, kind: kind, name: id, value: value, costBasis: value, gain: .zero(value.currency),
        priceAsOf: nil, priceStale: false, maturityDate: maturity, daysToMaturity: nil, detail: "")
    }
    let views = PlaceInvestment.byPlace([
      holding("a", "p1", .fixedDeposit, lkr(100), maturity: "2027-03-01"),
      holding("b", "p1", .fixedDeposit, lkr(50), maturity: "2027-01-01"),
      holding("c", "p2", .manualAsset, lkr(10)),
      holding("d", "p2", .mmf, Money(minor: 5, currency: "USD")),
      holding("e", "p2", .mmf, lkr(7)),
    ])
    #expect(views["p1"] == PlaceInvestment(value: [lkr(150)], holdingKind: .fixedDeposit, label: "Fixed deposit", maturesOn: "2027-01-01"))
    #expect(views["p2"]?.holdingKind == .mmf)
    #expect(views["p2"]?.label == "Holdings")
    #expect(views["p2"]?.value == [lkr(17), Money(minor: 5, currency: "USD")])
    #expect(views["p3"] == nil)
  }

  @Test("money sums per currency in currency order; percent rounds down without overflow")
  func moneyMaths() {
    #expect(PlaceMoney.sum([lkr(5), Money(minor: 3, currency: "USD"), lkr(-2)]) == [lkr(3), Money(minor: 3, currency: "USD")])
    #expect(PlaceMoney.sum([]) == [])
    #expect(PlaceMoney.percent(1, of: 3) == 33)
    #expect(PlaceMoney.percent(3_000, of: 4_000) == 75)
    #expect(PlaceMoney.percent(5_000, of: 4_000) == 125)
    #expect(PlaceMoney.percent(0, of: 4_000) == 0)
    #expect(PlaceMoney.percent(-5, of: 4_000) == 0)
    #expect(PlaceMoney.percent(5, of: 0) == 0)
    #expect(PlaceMoney.percent(9_007_199_254_740_991, of: 9_007_199_254_740_990) == 100)
  }
}
