import Foundation

// One draft per Plan form: what the form holds, its refusals (the server's `planning/validate.ts`
// limits, in plain words), the outcome-named save label, and the `SetPlanInput` it sends. Pure.

/// Savings on payday: none, a fixed amount, or a percent of each payday, between two places.
public struct SavingsDraft: Hashable, Sendable {
  public var mode: SavingsMode
  public var fixed: AmountInput
  /// A percent as typed: `20`, `25.5` (`25,5` where the region writes a decimal comma).
  public var percentText: String
  public var fromAccountId: String?
  public var toAccountId: String?
  /// The region's decimal mark (`DecimalText.currentSeparator` in the app).
  public let decimalSeparator: Character

  public init(_ savings: PlanView.Savings, currency: String, decimalSeparator: Character) {
    mode = savings.mode
    fixed = savings.mode == .fixed && savings.value > 0
      ? AmountInput(minor: savings.value, currency: currency) : AmountInput(currency: currency)
    percentText = savings.mode == .percent
      ? DecimalText.localized(
        PlanWording.formatBps(Int(savings.value)).replacingOccurrences(of: "%", with: ""),
        decimalSeparator: decimalSeparator)
      : "20"
    fromAccountId = savings.fromAccountId
    toAccountId = savings.toAccountId
    self.decimalSeparator = decimalSeparator
  }

  private var percent: Int? { PlanWording.parsePercent(percentText, decimalSeparator: decimalSeparator) }

  /// `Save Rs 50,000.00 each payday`, `Save 20% of each payday`, `Stop saving on payday`.
  public var primaryLabel: String {
    switch mode {
    case .fixed: fixed.minor > 0 ? "Save \(MoneyFormatter.format(fixed.money)) each payday" : "Save savings plan"
    case .percent: percent.map { "Save \(PlanWording.formatBps($0)) of each payday" } ?? "Save savings plan"
    default: "Stop saving on payday"
    }
  }

  public static let savedMessage = "Savings plan saved"

  public func validate() -> Result<SetPlanInput, PlacesProblem> {
    let value: Int64
    switch mode {
    case .fixed:
      guard fixed.minor > 0 else { return .failure(PlacesProblem("Type the amount to save each payday.")) }
      value = fixed.minor
    case .percent:
      guard let bps = percent, bps >= 1 else {
        return .failure(PlacesProblem("Type a percent from 0.01 to 100, like 20 or 12.5."))
      }
      value = Int64(bps)
    case .none:
      return .success(.savings(.init(mode: .none, value: 0, fromAccountId: fromAccountId, toAccountId: toAccountId)))
    case .unknown:
      return .failure(PlacesProblem("Choose how much to save."))
    }
    if let fromAccountId, fromAccountId == toAccountId {
      return .failure(PlacesProblem("Move the savings to a different account than the one it comes from."))
    }
    return .success(.savings(.init(mode: mode, value: value, fromAccountId: fromAccountId, toAccountId: toAccountId)))
  }
}

/// What is set aside each cycle before Safe to spend.
public struct ReservedDraft: Hashable, Sendable {
  public var amount: AmountInput

  public init(_ reserved: Money) {
    amount = AmountInput(minor: reserved.minor, currency: reserved.currency)
  }

  /// `Reserve Rs 25,000.00 each cycle`, `Reserve nothing each cycle`.
  public var primaryLabel: String {
    amount.minor == 0 ? "Reserve nothing each cycle" : "Reserve \(MoneyFormatter.format(amount.money)) each cycle"
  }

  public static let savedMessage = "Reserved amount saved"

  /// Empty is zero: nothing reserved.
  public func validate() -> Result<SetPlanInput, PlacesProblem> {
    .success(.reserved(amountMinor: amount.minor))
  }
}

/// An income source's payday profile (edited in the app; the web only lists them).
public struct IncomeDraft: Hashable, Sendable {
  public let accountId: String?
  public var name: String
  public var isSalary: Bool
  public var payerPattern: String
  public var expected: AmountInput
  /// 1...31; nil when it varies.
  public var expectedDay: Int?

  public init(_ income: PlanView.IncomeProfile?, currency: String) {
    accountId = income?.accountId
    name = income?.name ?? ""
    isSalary = income?.isSalary ?? true
    payerPattern = income?.payerPattern ?? ""
    expected = income?.expected.map { AmountInput(minor: $0.minor, currency: $0.currency) } ?? AmountInput(currency: currency)
    expectedDay = income?.expectedDay
  }

  public var primaryLabel: String {
    let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
    if accountId == nil { return trimmed.isEmpty ? "Add income" : "Add \(trimmed)" }
    return trimmed.isEmpty ? "Save income" : "Save \(trimmed)"
  }

  public var savedMessage: String { "Saved \(name.trimmingCharacters(in: .whitespacesAndNewlines))" }

  public func validate() -> Result<SetPlanInput, PlacesProblem> {
    let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmed.isEmpty { return .failure(PlacesProblem("Give the income a name, like Salary.")) }
    if trimmed.count > 80 { return .failure(PlacesProblem("Keep the name to 80 characters or fewer.")) }
    let pattern = PayeePattern.normalize(payerPattern)
    if !pattern.isEmpty, !(2...80).contains(pattern.count) {
      return .failure(PlacesProblem("The payer is 2 to 80 characters of the statement description."))
    }
    if let day = expectedDay, !(1...31).contains(day) {
      return .failure(PlacesProblem("The expected day is 1 to 31."))
    }
    return .success(
      .income(
        .init(
          accountId: accountId, name: trimmed, isSalary: isSalary,
          payerPattern: pattern.isEmpty ? .null : .value(pattern),
          expectedMinor: expected.minor > 0 ? .value(expected.minor) : .null,
          expectedDay: expectedDay.map { .value($0) } ?? .null)))
  }
}

/// A per-cycle limit on one category.
public struct CapDraft: Hashable, Sendable {
  /// Set when editing; the category can't change then.
  public let existing: PlanView.Cap?
  public var categoryId: String?
  public var amount: AmountInput

  public init(existing: PlanView.Cap?, currency: String) {
    self.existing = existing
    categoryId = existing?.categoryId
    amount = existing.map { AmountInput(minor: $0.cap.minor, currency: $0.cap.currency) } ?? AmountInput(currency: currency)
  }

  /// `Cap Groceries at Rs 40,000.00`, or `Save cap` before both are chosen.
  public func primaryLabel(categoryName: String?) -> String {
    guard let categoryName, amount.minor > 0 else { return "Save cap" }
    return "Cap \(categoryName) at \(MoneyFormatter.format(amount.money))"
  }

  public static let savedMessage = "Cap saved"

  public func validate() -> Result<SetPlanInput, PlacesProblem> {
    guard let categoryId else { return .failure(PlacesProblem("Choose a category.")) }
    guard amount.minor > 0 else { return .failure(PlacesProblem("Type the cap for each cycle.")) }
    return .success(.cap(categoryId: categoryId, capMinor: amount.minor))
  }

  /// Removing a cap (reversible: Undo sets it again).
  public static func removal(_ cap: PlanView.Cap) -> SetPlanInput { .cap(categoryId: cap.categoryId, capMinor: nil) }

  public static func restore(_ cap: PlanView.Cap) -> SetPlanInput { .cap(categoryId: cap.categoryId, capMinor: cap.cap.minor) }

  /// `Removed the Groceries cap`.
  public static func removedMessage(_ cap: PlanView.Cap) -> String { "Removed the \(cap.name) cap" }
}

/// A goal: a fixed target, or a moving one (price per unit × quantity), optionally only a deposit
/// share, with an optional target date.
public struct GoalDraft: Hashable, Sendable {
  public let id: String?
  public var name: String
  public var mode: GoalTargetMode
  public var target: AmountInput
  public var unitLabel: String
  public var unitPrice: AmountInput
  /// How many units, as typed: `15`, `2.5`.
  public var quantityText: String
  /// A deposit share as typed; empty for the whole price.
  public var depositText: String
  public var hasTargetDate: Bool
  public var targetDate: LocalDate
  /// The region's decimal mark (`DecimalText.currentSeparator` in the app).
  public let decimalSeparator: Character
  /// What the goal had, so clearing a field sends an explicit null.
  private let hadDeposit: Bool
  private let hadTargetDate: Bool

  public init(_ goal: GoalView?, currency: String, today: LocalDate, decimalSeparator: Character) {
    self.decimalSeparator = decimalSeparator
    id = goal?.id
    name = goal?.name ?? ""
    let perUnit = goal?.unitPrice != nil && goal?.quantityMilli != nil
    mode = perUnit ? .perUnit : .fixed
    let goalCurrency = goal?.fullPrice.currency ?? currency
    target = goal.flatMap { perUnit ? nil : AmountInput(minor: $0.fullPrice.minor, currency: goalCurrency) }
      ?? AmountInput(currency: goalCurrency)
    unitLabel = goal?.unitLabel ?? ""
    unitPrice = goal?.unitPrice.map { AmountInput(minor: $0.minor, currency: $0.currency) } ?? AmountInput(currency: goalCurrency)
    quantityText = goal?.quantityMilli.map {
      DecimalText.localized(PlanWording.formatScaled($0, scale: 3), decimalSeparator: decimalSeparator)
    } ?? ""
    depositText = goal?.depositBps.map {
      DecimalText.localized(
        PlanWording.formatBps($0).replacingOccurrences(of: "%", with: ""), decimalSeparator: decimalSeparator)
    } ?? ""
    hasTargetDate = goal?.targetDate != nil
    targetDate = goal?.targetDate.flatMap(LocalDate.init) ?? today.adding(days: 365)
    hadDeposit = goal?.depositBps != nil
    hadTargetDate = goal?.targetDate != nil
  }

  public var primaryLabel: String {
    let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
    if id != nil { return "Save changes" }
    return trimmed.isEmpty ? "Add goal" : "Add \(trimmed)"
  }

  public var savedMessage: String {
    let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
    return id == nil ? "Added \(trimmed)" : "Saved \(trimmed)"
  }

  /// The units as nett reads them, for the form to echo (`2.5 perch at Rs 1,500,000.00 each`), so a
  /// misread quantity shows before saving. Nil until the quantity and the price are both readable.
  public var perUnitSummary: String? {
    let unit = unitLabel.trimmingCharacters(in: .whitespacesAndNewlines)
    guard mode == .perUnit, !unit.isEmpty, let quantity = self.quantity, quantity > 0, unitPrice.minor > 0
    else { return nil }
    return "\(PlanWording.formatScaled(quantity, scale: 3)) \(unit) at \(MoneyFormatter.format(unitPrice.money)) each"
  }

  private var quantity: Int64? {
    PlanWording.parseScaled(quantityText, scale: 3, decimalSeparator: decimalSeparator)
  }

  public func validate() -> Result<SetPlanInput, PlacesProblem> {
    let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmed.isEmpty { return .failure(PlacesProblem("Give the goal a name.")) }
    if trimmed.count > 80 { return .failure(PlacesProblem("Keep the name to 80 characters or fewer.")) }
    let deposit = depositText.trimmingCharacters(in: .whitespaces)
    var depositBps: Nullable<Int>? = hadDeposit ? .null : nil
    if !deposit.isEmpty {
      guard let bps = PlanWording.parsePercent(deposit, decimalSeparator: decimalSeparator), bps >= 1 else {
        return .failure(PlacesProblem("The deposit share is a percent from 0.01 to 100, like 25."))
      }
      depositBps = .value(bps)
    }
    let date: Nullable<String>? = hasTargetDate ? .value(targetDate.description) : (hadTargetDate ? .null : nil)
    var goal = GoalInput(
      id: id, name: trimmed, currency: target.currency, targetMode: mode, depositBps: depositBps, targetDate: date)
    switch mode {
    case .fixed:
      guard target.minor > 0 else { return .failure(PlacesProblem("Type the target amount.")) }
      goal.targetMinor = target.minor
    case .perUnit:
      let unit = unitLabel.trimmingCharacters(in: .whitespacesAndNewlines)
      guard (1...20).contains(unit.count) else {
        return .failure(PlacesProblem("Name the unit in up to 20 characters, like perch."))
      }
      guard let quantity, quantity > 0 else {
        return .failure(PlacesProblem("Type how many units, like 15 or 2.5."))
      }
      guard unitPrice.minor > 0 else { return .failure(PlacesProblem("Type the price per unit.")) }
      goal.unitLabel = unit
      goal.unitPriceMinor = unitPrice.minor
      goal.quantityMilli = quantity
    }
    return .success(.goal(goal))
  }
}

/// Today's unit price for a money-market fund.
public struct PriceDraft: Hashable, Sendable {
  public let holdingId: String
  public let holdingName: String
  public let currency: String
  /// The price as the fund publishes it, up to six decimals: `35.4554` (`35,4554` where the region
  /// writes a decimal comma).
  public var text: String
  /// The region's decimal mark (`DecimalText.currentSeparator` in the app).
  public let decimalSeparator: Character

  public init(
    holdingId: String, holdingName: String, currency: String, decimalSeparator: Character, text: String = ""
  ) {
    self.holdingId = holdingId
    self.holdingName = holdingName
    self.currency = currency
    self.decimalSeparator = decimalSeparator
    self.text = text
  }

  /// `Set SAMPLE MMF to Rs 35.4554 a unit` once the price reads, so the button says what is saved.
  public var primaryLabel: String {
    guard let micro, micro > 0 else { return "Save price" }
    return "Set \(holdingName) to \(MoneyFormatter.prefix(currency))\(PlanWording.formatScaled(micro, scale: 6)) a unit"
  }

  public static let savedMessage = "Price saved"

  private var micro: Int64? { PlanWording.parseScaled(text, scale: 6, decimalSeparator: decimalSeparator) }

  public func validate(today: LocalDate) -> Result<SetPlanInput, PlacesProblem> {
    guard let micro, micro > 0 else {
      return .failure(PlacesProblem("Type the price per unit, up to six decimals, like 35.4554."))
    }
    return .success(.holdingPrice(.init(holdingId: holdingId, priceMicro: micro, asOf: today.description, source: .manual)))
  }
}

/// A project keeps its spending out of personal spending and Safe to spend.
public struct ProjectDraft: Hashable, Sendable {
  public let id: String?
  public var name: String
  /// Empty: no budget.
  public var budget: AmountInput
  public var status: ProjectStatus
  private let hadBudget: Bool

  public init(_ project: PlanView.Project?, currency: String) {
    id = project?.id
    name = project?.name ?? ""
    budget = project?.budget.map { AmountInput(minor: $0.minor, currency: $0.currency) } ?? AmountInput(currency: currency)
    status = project?.status ?? .active
    hadBudget = project?.budget != nil
  }

  public var primaryLabel: String {
    let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
    if id != nil { return "Save changes" }
    return trimmed.isEmpty ? "Add project" : "Add \(trimmed)"
  }

  public var savedMessage: String {
    let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
    return id == nil ? "Added \(trimmed)" : "Saved \(trimmed)"
  }

  public func validate() -> Result<SetPlanInput, PlacesProblem> {
    let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmed.isEmpty { return .failure(PlacesProblem("Give the project a name.")) }
    if trimmed.count > 80 { return .failure(PlacesProblem("Keep the name to 80 characters or fewer.")) }
    let budgetMinor: Nullable<Int64>? = budget.isEmpty ? (hadBudget ? .null : nil) : .value(budget.minor)
    return .success(.project(.init(id: id, name: trimmed, budgetMinor: budgetMinor, status: id == nil ? nil : status)))
  }
}

/// A bill split by weights every time its description appears: my share to a category, theirs
/// owed to me.
public struct SharedBillDraft: Hashable, Sendable {
  public static let maxWeight = 99

  public let id: String?
  public var name: String
  public var pattern: String
  public var categoryId: String?
  public var myWeight: Int
  /// Weight per person id; 0 leaves someone out.
  public var weights: [String: Int]
  /// The bill's shares for people the picker doesn't list (archived people), in the bill's order.
  /// The engine still splits to them, so a save carries them through unchanged.
  private let retained: [PersonShare]
  private let accountId: String?
  private let active: Bool?

  /// A new bill splits evenly with everyone (web); an existing one keeps its weights.
  public init(_ bill: PlanView.SharedBill?, people: [NamedRef]) {
    id = bill?.id
    name = bill?.name ?? ""
    pattern = bill?.matchPattern ?? ""
    categoryId = bill?.myCategoryId
    myWeight = bill?.myWeight ?? 1
    let existing = Dictionary(bill?.shares.map { ($0.personId, $0.weight) } ?? [], uniquingKeysWith: { first, _ in first })
    weights = Dictionary(uniqueKeysWithValues: people.map { ($0.id, bill == nil ? 1 : existing[$0.id] ?? 0) })
    let listed = Set(people.map(\.id))
    retained = (bill?.shares ?? []).filter { !listed.contains($0.personId) && $0.weight > 0 }
    accountId = bill?.accountId
    active = bill?.active
  }

  public var primaryLabel: String {
    let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
    if id != nil { return "Save changes" }
    return trimmed.isEmpty ? "Add shared bill" : "Add \(trimmed)"
  }

  public var savedMessage: String { "Saved \(name.trimmingCharacters(in: .whitespacesAndNewlines))" }

  /// The people sharing, in `people` order, then any retained share whose person isn't listed.
  public func shares(people: [NamedRef]) -> [PersonShare] {
    let listed = Set(people.map(\.id))
    let picked = people.compactMap { person -> PersonShare? in
      let weight = weights[person.id] ?? retained.first { $0.personId == person.id }?.weight ?? 0
      return weight > 0 ? PersonShare(personId: person.id, weight: weight) : nil
    }
    return picked + retained.filter { !listed.contains($0.personId) }
  }

  public func validate(people: [NamedRef]) -> Result<SetPlanInput, PlacesProblem> {
    let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmed.isEmpty { return .failure(PlacesProblem("Give the bill a name.")) }
    if trimmed.count > 80 { return .failure(PlacesProblem("Keep the name to 80 characters or fewer.")) }
    let match = PayeePattern.normalize(pattern)
    guard (2...120).contains(match.count) else {
      return .failure(PlacesProblem("Type 2 to 120 characters of the description, as the SMS or statement shows it."))
    }
    guard let categoryId else { return .failure(PlacesProblem("Choose the category for your share.")) }
    let range = 0...Self.maxWeight
    guard range.contains(myWeight), weights.values.allSatisfy(range.contains) else {
      return .failure(PlacesProblem("Shares are whole numbers from 0 to \(Self.maxWeight)."))
    }
    let shares = shares(people: people)
    guard !shares.isEmpty else { return .failure(PlacesProblem("Share it with at least one person.")) }
    return .success(
      .sharedBill(
        SharedBillTemplateInput(
          id: id, name: trimmed, matchPattern: match, accountId: id == nil ? nil : (accountId.map { .value($0) } ?? .null),
          myCategoryId: categoryId, myWeight: myWeight, shares: shares, active: active)))
  }
}
