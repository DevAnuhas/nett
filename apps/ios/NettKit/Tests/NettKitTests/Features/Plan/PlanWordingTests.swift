import Foundation
import Testing
@testable import NettKit

@Suite("Plan: exact decimals and sentences (web lib/plan)")
struct PlanWordingTests {
  private let today = LocalDate("2026-12-04")!
  private let lkr = { (minor: Int64) in Money(minor: minor, currency: "LKR") }

  @Test("basis points as percents", arguments: [
    (2_000, "20%"), (2_550, "25.5%"), (1_234, "12.34%"), (5, "0.05%"), (10_000, "100%"), (0, "0%"), (101, "1.01%"),
  ])
  func formatBps(bps: Int, expected: String) {
    #expect(PlanWording.formatBps(bps) == expected)
  }

  @Test("percents typed as text", arguments: [
    ("20", 2_000), ("25.5", 2_550), ("12.34", 1_234), (" 20% ", 2_000), ("20 %", 2_000), ("100", 10_000), ("0", 0),
    ("0.01", 1),
  ])
  func parsePercent(text: String, expected: Int) {
    #expect(PlanWording.parsePercent(text) == expected)
  }

  @Test("not percents", arguments: ["", "abc", "100.01", "1000", "12.345", "-5", ".5", "5.", "1,5"])
  func notPercents(text: String) {
    #expect(PlanWording.parsePercent(text) == nil)
  }

  @Test("scaled decimals, exactly")
  func parseScaled() {
    #expect(PlanWording.parseScaled("35.4554", scale: 6) == 35_455_400)
    #expect(PlanWording.parseScaled("1,234.5", scale: 3) == 1_234_500)
    #expect(PlanWording.parseScaled("15", scale: 3) == 15_000)
    #expect(PlanWording.parseScaled(" 0.000001 ", scale: 6) == 1)
    #expect(PlanWording.parseScaled("1.0000001", scale: 6) == nil)
    #expect(PlanWording.parseScaled("12.", scale: 3) == nil)
    #expect(PlanWording.parseScaled(".5", scale: 3) == nil)
    #expect(PlanWording.parseScaled("-1", scale: 3) == nil)
    #expect(PlanWording.parseScaled("1234567890123", scale: 0) == nil)
    #expect(PlanWording.parseScaled("999999999999", scale: 6) == nil, "beyond a safe integer")
    #expect(PlanWording.formatScaled(15_000, scale: 3) == "15")
    #expect(PlanWording.formatScaled(2_500, scale: 3) == "2.5")
    #expect(PlanWording.formatScaled(1_250, scale: 3) == "1.25")
    #expect(PlanWording.formatScaled(5, scale: 3) == "0.005")
  }

  @Test("decimals as the region types them: its mark is the decimal, the other only grouping in threes")
  func regionDecimals() {
    #expect(PlanWording.parseScaled("35,4554", scale: 6, decimalSeparator: ",") == 35_455_400)
    #expect(PlanWording.parseScaled("1.234,5", scale: 3, decimalSeparator: ",") == 1_234_500)
    #expect(PlanWording.parseScaled("1 234,5", scale: 3, decimalSeparator: ",") == 1_234_500)
    #expect(PlanWording.parseScaled("1\u{202F}234,5", scale: 3, decimalSeparator: ",") == 1_234_500)
    #expect(PlanWording.parseScaled("2,5", scale: 3, decimalSeparator: ",") == 2_500)
    #expect(PlanWording.parseScaled("35.4554", scale: 6, decimalSeparator: ",") == nil)
    #expect(PlanWording.parseScaled("35,4554", scale: 6) == nil, "never 354554")
    #expect(PlanWording.parseScaled("2,5", scale: 3) == nil, "never 25")
    #expect(PlanWording.parseScaled("1,23,456", scale: 3) == nil)
    #expect(PlanWording.parseScaled("1,234.5,6", scale: 3) == nil)
    #expect(PlanWording.parseScaled("1.2.3", scale: 3) == nil)
    #expect(PlanWording.parseScaled("12,", scale: 3, decimalSeparator: ",") == nil)
    #expect(PlanWording.parsePercent("12,5", decimalSeparator: ",") == 1_250)
    #expect(PlanWording.parsePercent("12,5 %", decimalSeparator: ",") == 1_250)
    #expect(PlanWording.parsePercent("12.5", decimalSeparator: ",") == nil)
    #expect(DecimalText.separator(for: Locale(identifier: "de_DE")) == ",")
    #expect(DecimalText.separator(for: Locale(identifier: "en_LK")) == ".")
    #expect(DecimalText.localized("2.5", decimalSeparator: ",") == "2,5")
    #expect(DecimalText.localized("2.5", decimalSeparator: ".") == "2.5")
  }

  @Test("savings sentences (web savingsSentence)")
  func savings() {
    let names = ["a": "ComBank debit", "b": "Sampath savings"]
    #expect(
      PlanWording.savingsSentence(.init(mode: .fixed, value: 5_000_000, fromAccountId: "a", toAccountId: "b"), names: names, currency: "LKR")
        == "Rs 50,000.00 each payday, from ComBank debit to Sampath savings.")
    #expect(
      PlanWording.savingsSentence(.init(mode: .percent, value: 2_000, fromAccountId: "a", toAccountId: nil), names: names, currency: "LKR")
        == "20% of each payday, once you choose the accounts.")
    #expect(
      PlanWording.savingsSentence(.init(mode: .none, value: 0, fromAccountId: nil, toAccountId: nil), names: names, currency: "LKR")
        == "No savings are moved automatically on payday.")
  }

  @Test("income lines (web payday rows)")
  func income() {
    let salary = PlanView.IncomeProfile(
      accountId: "s", name: "Salary", isSalary: true, payerPattern: "SAMPLE EMPLOYER", expected: lkr(25_000_000), expectedDay: 25)
    #expect(PlanWording.incomeLine(salary) == "Rs 250,000.00, around the 25th, from SAMPLE EMPLOYER")
    let varies = PlanView.IncomeProfile(accountId: "s", name: "Freelance", isSalary: false, payerPattern: nil, expected: nil, expectedDay: nil)
    #expect(PlanWording.incomeLine(varies) == "Amount varies")
  }

  @Test("goal unit lines and chips")
  func goals() throws {
    let goals = SampleData.planScreen.goals
    let gold = try #require(goals.first { $0.id == SampleData.Ids.goldGoal })
    #expect(PlanWording.goalUnitLine(gold) == "2 sovereign")
    var deposit = gold
    deposit.depositBps = 2_500
    #expect(PlanWording.goalUnitLine(deposit) == "2 sovereign, 25% deposit")
    #expect(PlanWording.goalChips(gold, today: today).map(\.label) == ["Not on track at the current rate", "Later than 30 Apr 2027"])
    let laptop = try #require(goals.first { $0.id == SampleData.Ids.laptopGoal })
    #expect(PlanWording.goalUnitLine(laptop) == nil)
    #expect(PlanWording.goalChips(laptop, today: today) == [FreshnessChip(.verified, "On track")])
    #expect(PlanWording.progress(2_666) == 0.2666)
    #expect(PlanWording.progress(12_000) == 1 && PlanWording.progress(-3) == 0)
  }

  @Test("holding chips: a stale price's age and the maturity")
  func holdings() {
    func holding(stale: Bool, asOf: String?, days: Int?, maturity: String?) -> HoldingView {
      HoldingView(
        id: "h", accountId: "a", kind: .mmf, name: "Fund", value: lkr(1), costBasis: lkr(1), gain: lkr(0), priceAsOf: asOf,
        priceStale: stale, maturityDate: maturity, daysToMaturity: days, detail: "")
    }
    #expect(PlanWording.holdingChips(holding(stale: true, asOf: "2026-11-21", days: nil, maturity: nil), today: today).map(\.label) == ["Price is 13 days old"])
    #expect(PlanWording.holdingChips(holding(stale: false, asOf: "2026-11-21", days: nil, maturity: nil), today: today).isEmpty)
    #expect(PlanWording.holdingChips(holding(stale: false, asOf: nil, days: 180, maturity: "2027-06-02"), today: today).map(\.label) == ["Matures in 180 days (2 Jun 2027)"])
    #expect(PlanWording.holdingChips(holding(stale: false, asOf: nil, days: 1, maturity: nil), today: today).map(\.label) == ["Matures in 1 day"])
    #expect(PlanWording.holdingChips(holding(stale: false, asOf: nil, days: 0, maturity: nil), today: today).map(\.label) == ["Matures today"])
    #expect(PlanWording.holdingChips(holding(stale: false, asOf: nil, days: -3, maturity: "2026-12-01"), today: today).map(\.label) == ["Matured (1 Dec)"])
  }

  @Test("shared bills, usage and budgets")
  func billsAndProjects() {
    let bill = PlanView.SharedBill(
      id: "w", name: "Water", matchPattern: "SAMPLE WATER BOARD", accountId: nil, myCategoryId: "u", myWeight: 2,
      shares: [PersonShare(personId: "ama", weight: 1), PersonShare(personId: "gone", weight: 3)], active: true, hitCount: 1)
    #expect(PlanWording.sharedBillSplit(bill, names: ["ama": "Ama"]) == "When the description contains SAMPLE WATER BOARD: you x2, Ama, someone x3")
    #expect(PlanWording.usedLine(1) == "Used 1 time" && PlanWording.usedLine(0) == "Used 0 times")
    let project = PlanView.Project(id: "p", name: "Roof", status: .active, budget: lkr(15_000_000), spent: lkr(0))
    #expect(PlanWording.budgetLine(project) == "Budget Rs 150,000.00")
    #expect(PlanWording.budgetLine(.init(id: "p", name: "Roof", status: .active, budget: nil, spent: lkr(0))) == "No budget")
  }

  @Test("the savings proposal appears only while the cycle proposes one")
  func proposal() throws {
    var screen = SampleData.planScreen
    let names = [SampleData.Ids.comBank: "ComBank debit", SampleData.Ids.sampath: "Sampath savings"]
    let proposal = try #require(PlanWording.savingsProposal(screen, names: names))
    #expect(proposal.cycleId == SampleData.Ids.cycle)
    #expect(proposal.sentence == "Payday savings: move Rs 50,000.00 from ComBank debit to Sampath savings.")
    #expect(proposal.confirmLabel == "Move Rs 50,000.00 to Sampath savings")
    #expect(proposal.skipLabel == "Skip this payday")
    #expect(proposal.confirmMessage.contains("estimated transfer of Rs 50,000.00 from ComBank debit to Sampath savings"))
    #expect(proposal.confirmMessage.hasSuffix("If it doesn't happen, void it from its transaction in Timeline."))
    #expect(!proposal.confirmMessage.contains("can't be changed"), "it can: voided from its transaction")
    #expect(PlanWording.savingsProposal(screen, names: [:])?.sentence == "Payday savings: move Rs 50,000.00 to savings.")
    screen.safeToSpend.cycle?.savings?.status = .confirmed
    #expect(PlanWording.savingsProposal(screen, names: names) == nil)
    screen.safeToSpend.cycle = nil
    #expect(PlanWording.savingsProposal(screen, names: names) == nil)
  }

  @Test("moving money into savings is never red; skipping the payday's saving is")
  func savingsDecisionTone() {
    #expect(!PlanWording.SavingsProposal.isDestructive(.confirm))
    #expect(PlanWording.SavingsProposal.isDestructive(.skip))
  }
}
