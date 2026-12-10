import Foundation

/// Plan wording and exact decimal maths: ports of the web's `lib/plan/format.ts`,
/// `lib/plan/decimal.ts` and the Plan section components. Basis points and scaled integers in,
/// text out; never floating point. Pure.
public enum PlanWording {
  /// 2000 → `20%`, 2550 → `25.5%`, 1234 → `12.34%` (web `formatBps`).
  public static func formatBps(_ bps: Int) -> String {
    let whole = bps / 100
    let rest = abs(bps % 100)
    if rest == 0 { return "\(whole)%" }
    let decimals = rest % 10 == 0 ? String(rest / 10) : (rest < 10 ? "0\(rest)" : String(rest))
    return "\(whole).\(decimals)%"
  }

  /// `20`, `25.5`, `12.34`, `20%` → basis points; nil unless it is a percent from 0 to 100 with at
  /// most two decimals (web `parsePercent`). `decimalSeparator` is the region's (`DecimalText`):
  /// with ",", `25,5` is 25.5%.
  public static func parsePercent(_ text: String, decimalSeparator: Character = ".") -> Int? {
    var raw = text.trimmingCharacters(in: .whitespaces)
    if raw.hasSuffix("%") { raw = String(raw.dropLast()) }
    guard let body = DecimalText.normalized(raw, decimalSeparator: decimalSeparator) else { return nil }
    let parts = body.split(separator: ".", omittingEmptySubsequences: false)
    guard (1...2).contains(parts.count), let wholeText = parts.first,
      (1...3).contains(wholeText.count), wholeText.allSatisfy(\.isASCIIDigitForPlan),
      let whole = Int(wholeText)
    else { return nil }
    var fraction = 0
    if parts.count == 2 {
      let digits = parts[1]
      guard (1...2).contains(digits.count), digits.allSatisfy(\.isASCIIDigitForPlan),
        let value = Int(digits.count == 1 ? "\(digits)0" : String(digits))
      else { return nil }
      fraction = value
    }
    let bps = whole * 100 + fraction
    return bps > 10_000 ? nil : bps
  }

  /// `35.4554` at scale 6 → 35455400; grouping in threes allowed; nil for anything else or more
  /// decimals than the scale (web `parseScaled`). `decimalSeparator` is the region's
  /// (`DecimalText`): with ",", `35,4554` is 35.4554, and with "." it is refused, never 354554.
  public static func parseScaled(_ text: String, scale: Int, decimalSeparator: Character = ".") -> Int64? {
    guard let body = DecimalText.normalized(text, decimalSeparator: decimalSeparator) else { return nil }
    let parts = body.split(separator: ".", omittingEmptySubsequences: false)
    guard (1...2).contains(parts.count), let wholeText = parts.first,
      (1...12).contains(wholeText.count), wholeText.allSatisfy(\.isASCIIDigitForPlan),
      let whole = Int64(wholeText)
    else { return nil }
    let fractionText = parts.count == 2 ? String(parts[1]) : ""
    guard fractionText.count <= scale, fractionText.allSatisfy(\.isASCIIDigitForPlan),
      parts.count == 1 || !fractionText.isEmpty
    else { return nil }
    let padded = fractionText + String(repeating: "0", count: scale - fractionText.count)
    let unit = Int64(MoneyFormatter.power(10, scale))
    let (scaled, overflow) = whole.multipliedReportingOverflow(by: unit)
    let (value, overflowSum) = scaled.addingReportingOverflow(Int64(padded) ?? 0)
    guard !overflow, !overflowSum, value <= 9_007_199_254_740_991 else { return nil }
    return value
  }

  /// 15000 at scale 3 → `15`, 2500 → `2.5`, 1250 → `1.25` (web `formatMilli`, any scale).
  public static func formatScaled(_ value: Int64, scale: Int) -> String {
    let unit = Int64(MoneyFormatter.power(10, scale))
    let whole = value / unit
    var fraction = String(abs(value % unit))
    fraction = String(repeating: "0", count: max(scale - fraction.count, 0)) + fraction
    while fraction.hasSuffix("0") { fraction.removeLast() }
    return fraction.isEmpty ? String(whole) : "\(whole).\(fraction)"
  }

  /// What moves to savings on payday (web `savingsSentence`).
  public static func savingsSentence(_ savings: PlanView.Savings, names: [String: String], currency: String) -> String {
    let amount: String
    switch savings.mode {
    case .fixed: amount = "\(MoneyFormatter.format(Money(minor: savings.value, currency: currency))) each payday"
    case .percent: amount = "\(formatBps(Int(savings.value))) of each payday"
    default: return "No savings are moved automatically on payday."
    }
    guard let from = savings.fromAccountId.flatMap({ names[$0] }), let to = savings.toAccountId.flatMap({ names[$0] })
    else { return "\(amount), once you choose the accounts." }
    return "\(amount), from \(from) to \(to)."
  }

  /// `Rs 250,000.00, around the 25th, from SAMPLE EMPLOYER` / `Amount varies` (web payday rows).
  public static func incomeLine(_ income: PlanView.IncomeProfile) -> String {
    var line = income.expected.map { MoneyFormatter.format($0) } ?? "Amount varies"
    if let day = income.expectedDay { line += ", around the \(PlacesFormat.ordinal(day))" }
    if let payer = income.payerPattern { line += ", from \(payer)" }
    return line
  }

  /// `2 sovereign, 25% deposit` for a per-unit goal; nil for a fixed one (web `unitLine`).
  public static func goalUnitLine(_ goal: GoalView) -> String? {
    guard let unit = goal.unitLabel, let quantity = goal.quantityMilli, goal.unitPrice != nil else { return nil }
    let deposit = goal.depositBps.map { ", \(formatBps($0)) deposit" } ?? ""
    return "\(formatScaled(quantity, scale: 3)) \(unit)\(deposit)"
  }

  /// The goal's chips (web `GoalsSection`).
  public static func goalChips(_ goal: GoalView, today: LocalDate) -> [FreshnessChip] {
    var chips: [FreshnessChip] = []
    if goal.projectedDate == nil { chips.append(FreshnessChip(.stale, "Not on track at the current rate")) }
    if goal.onTrack == true { chips.append(FreshnessChip(.verified, "On track")) }
    if goal.onTrack == false, let target = goal.targetDate {
      chips.append(FreshnessChip(.stale, "Later than \(DayText.shortDate(target, today: today))"))
    }
    return chips
  }

  /// Progress 0...1 for a `ProgressView`, from basis points, clamped.
  public static func progress(_ bps: Int) -> Double {
    Double(min(max(bps, 0), 10_000)) / 10_000
  }

  /// A holding's chips: a stale price's age, and when a deposit matures (web `HoldingsSection`;
  /// the maturity date is the app's addition).
  public static func holdingChips(_ holding: HoldingView, today: LocalDate) -> [FreshnessChip] {
    var chips: [FreshnessChip] = []
    if holding.priceStale, let asOf = holding.priceAsOf, let date = LocalDate(asOf) {
      chips.append(FreshnessChip(.stale, "Price is \(date.days(until: today)) days old"))
    }
    if let days = holding.daysToMaturity {
      let when = holding.maturityDate.map { " (\(DayText.shortDate($0, today: today)))" } ?? ""
      let text = days < 0 ? "Matured\(when)" : days == 0 ? "Matures today" : "Matures in \(PlacesFormat.count(days, "day", "days"))\(when)"
      chips.append(FreshnessChip(.neutral, text))
    }
    return chips
  }

  /// `When the description contains SAMPLE WATER BOARD: you, Ama x2` (web Plan shared bills).
  public static func sharedBillSplit(_ bill: PlanView.SharedBill, names: [String: String]) -> String {
    let me = bill.myWeight == 1 ? "you" : "you x\(bill.myWeight)"
    let them = bill.shares.map { share in
      let name = names[share.personId] ?? "someone"
      return share.weight == 1 ? name : "\(name) x\(share.weight)"
    }
    return "When the description contains \(bill.matchPattern): " + ([me] + them).joined(separator: ", ")
  }

  /// `Used 1 time`, `Used 2 times`.
  public static func usedLine(_ count: Int) -> String { "Used \(PlacesFormat.count(count, "time", "times"))" }

  /// `Budget Rs 150,000.00` / `No budget`.
  public static func budgetLine(_ project: PlanView.Project) -> String {
    project.budget.map { "Budget \(MoneyFormatter.format($0))" } ?? "No budget"
  }

  /// The savings decision when the current cycle proposes a transfer (§5.8).
  public struct SavingsProposal: Hashable, Sendable {
    public let cycleId: String
    public let amount: Money
    public let fromName: String?
    public let toName: String?

    /// `Payday savings: move Rs 50,000.00 from ComBank debit to Sampath savings.`
    public var sentence: String {
      let money = MoneyFormatter.format(amount)
      guard let fromName, let toName else { return "Payday savings: move \(money) to savings." }
      return "Payday savings: move \(money) from \(fromName) to \(toName)."
    }

    /// `Move Rs 50,000.00 to Sampath savings`.
    public var confirmLabel: String {
      "Move \(MoneyFormatter.format(amount)) to \(toName ?? "savings")"
    }

    public let skipLabel = "Skip this payday"

    /// The confirmation that states what confirming does.
    public var confirmMessage: String {
      "Nett records an estimated transfer of \(MoneyFormatter.format(amount))"
        + (fromName.map { " from \($0)" } ?? "") + (toName.map { " to \($0)" } ?? "")
        + ". Your statements confirm it later. If it doesn't happen, void it from its transaction in Timeline."
    }

    public let skipMessage = "Nothing moves to savings this cycle, and Nett won't ask again until the next payday."

    /// Whether the confirmation's button for `decision` is red. Skipping gives up this payday's
    /// saving; moving money into savings is a good action and is never drawn as destructive (red
    /// means destructive, owner rule UI1). Whether to confirm the move at all is a question for the owner.
    public static func isDestructive(_ decision: SavingsDecision) -> Bool { decision == .skip }
  }

  /// The proposal to decide, when the current cycle has one.
  public static func savingsProposal(_ screen: PlanScreen, names: [String: String]) -> SavingsProposal? {
    guard let cycle = screen.safeToSpend.cycle, let id = cycle.id, let savings = cycle.savings,
      savings.status == .proposed, savings.proposed.minor > 0
    else { return nil }
    return SavingsProposal(
      cycleId: id, amount: savings.proposed, fromName: screen.plan.savings.fromAccountId.flatMap { names[$0] },
      toName: screen.plan.savings.toAccountId.flatMap { names[$0] })
  }
}

extension Character {
  fileprivate var isASCIIDigitForPlan: Bool { isASCII && isNumber }
}
