import Foundation

// `setPlan`: one section of the plan at a time, validated like packages/mcp/src/plan-input.ts.

extension MockState {
  mutating func setPlan(_ input: SetPlanInput) throws(APIError) -> PlanView {
    switch input {
    case .savings(let savings):
      guard savings.value >= 0, savings.mode != .percent || savings.value <= 10_000 else {
        throw .invalidInput("Savings must be zero or more (a percentage at most 100%).")
      }
      // The server's validate.ts: a fixed amount must be more than 0 (stop saving with mode none).
      guard savings.mode != .fixed || savings.value > 0 else { throw .invalidInput("value: must be more than 0") }
      for id in [savings.fromAccountId, savings.toAccountId].compactMap(\.self) { _ = try moneyPlace(id) }
      plan.savings = PlanView.Savings(
        mode: savings.mode, value: savings.value, fromAccountId: savings.fromAccountId, toAccountId: savings.toAccountId)
    case .reserved(let amountMinor):
      guard amountMinor >= 0 else { throw .invalidInput("Reserved must be zero or more.") }
      plan.reserved = Money(minor: amountMinor, currency: currency)
    case .income(let income):
      try setIncome(income)
    case .cap(let categoryId, let capMinor):
      let category = try categoryRef(categoryId)
      plan.caps.removeAll { $0.categoryId == categoryId }
      if let capMinor {
        guard capMinor > 0 else { throw .invalidInput("A cap must be more than zero; remove it instead.") }
        plan.caps.append(
          PlanView.Cap(
            categoryId: category.id, name: category.name, cap: Money(minor: capMinor, currency: currency),
            spent: Money(minor: 0, currency: currency)))
      }
    case .sharedBill(let template):
      try setSharedBill(template)
    case .goal(let goal):
      try setGoal(goal)
    case .holding(let holding):
      try setHolding(holding)
    case .holdingPrice(let price):
      guard price.priceMicro > 0, LocalDate(price.asOf) != nil else {
        throw .invalidInput("Give a price above zero and its date (YYYY-MM-DD).")
      }
      guard let index = holdings.firstIndex(where: { $0.id == price.holdingId }) else {
        throw .notFound("No holding \(price.holdingId).")
      }
      holdings[index].priceAsOf = price.asOf
      holdings[index].priceStale = (LocalDate(price.asOf)?.days(until: today) ?? 0) > 7
    case .project(let project):
      try setProject(project)
    case .savingsDecision(let decision):
      guard decision.cycleId == SampleData.Ids.cycle else { throw .notFound("No cycle \(decision.cycleId).") }
      savingsStatus = decision.decision == .confirm ? .confirmed : .skipped
    case .unknown:
      throw .invalidInput("This app version can't change that part of the plan.")
    }
    record("set_plan", target: "plan", id: input.section)
    return try planView()
  }

  private mutating func setIncome(_ income: SetPlanInput.Income) throws(APIError) {
    if case .value(let day)? = income.expectedDay, !(1...31).contains(day) {
      throw .invalidInput("The expected day must be 1 to 31.")
    }
    if case .value(let minor)? = income.expectedMinor, minor < 0 {
      throw .invalidInput("Expected income must be zero or more.")
    }
    let index = plan.incomeProfiles.firstIndex { $0.accountId == (income.accountId ?? $0.accountId) }
    var profile = index.map { plan.incomeProfiles[$0] }
      ?? PlanView.IncomeProfile(
        accountId: income.accountId ?? nextId("b1"), name: "Income", isSalary: income.isSalary, payerPattern: nil,
        expected: nil, expectedDay: nil)
    if let name = income.name { profile.name = try Self.label(name, what: "Name", max: 80) }
    profile.isSalary = income.isSalary
    switch income.payerPattern {
    case nil: break
    case .null?: profile.payerPattern = nil
    case .value(let pattern)?: profile.payerPattern = try Self.label(pattern, what: "Payer pattern", max: 120).uppercased()
    }
    switch income.expectedMinor {
    case nil: break
    case .null?: profile.expected = nil
    case .value(let minor)?: profile.expected = Money(minor: minor, currency: currency)
    }
    switch income.expectedDay {
    case nil: break
    case .null?: profile.expectedDay = nil
    case .value(let day)?: profile.expectedDay = day
    }
    if let index { plan.incomeProfiles[index] = profile } else { plan.incomeProfiles.append(profile) }
  }

  private mutating func setSharedBill(_ template: SharedBillTemplateInput) throws(APIError) {
    let name = try Self.label(template.name, what: "Name", max: 80)
    let pattern = try Self.label(template.matchPattern, what: "Match pattern", max: 120)
    _ = try categoryRef(template.myCategoryId)
    guard !template.shares.isEmpty, template.shares.allSatisfy({ $0.weight >= 1 }), template.myWeight >= 0 else {
      throw .invalidInput("A shared bill needs at least one person with a weight of 1 or more.")
    }
    for share in template.shares { _ = try personRef(share.personId) }
    let existing = template.id.flatMap { id in plan.sharedBills.firstIndex { $0.id == id } }
    if template.id != nil, existing == nil { throw .notFound("No shared bill \(template.id ?? "").") }
    let accountId: String? = switch template.accountId {
    case nil: existing.flatMap { plan.sharedBills[$0].accountId }
    case .null?: nil
    case .value(let id)?: try moneyPlace(id).id
    }
    let bill = PlanView.SharedBill(
      id: template.id ?? nextId("61"), name: name, matchPattern: pattern.uppercased(), accountId: accountId,
      myCategoryId: template.myCategoryId, myWeight: template.myWeight, shares: template.shares,
      active: template.active ?? true, hitCount: existing.map { plan.sharedBills[$0].hitCount } ?? 0)
    if let existing { plan.sharedBills[existing] = bill } else { plan.sharedBills.append(bill) }
  }

  private mutating func setGoal(_ input: GoalInput) throws(APIError) {
    let name = try Self.label(input.name, what: "Name", max: 80)
    let existing = input.id.flatMap { id in goals.firstIndex { $0.id == id } }
    if input.id != nil, existing == nil { throw .notFound("No goal \(input.id ?? "").") }
    if input.archived == true {
      if let existing { goals.remove(at: existing) }
      return
    }
    let goalCurrency = input.currency ?? currency
    let fullPrice: Int64
    switch input.targetMode {
    case .fixed:
      guard let target = input.targetMinor, target > 0 else { throw .invalidInput("Give the goal's target amount.") }
      fullPrice = target
    case .perUnit:
      guard let unit = input.unitPriceMinor, let quantity = input.quantityMilli, unit > 0, quantity > 0 else {
        throw .invalidInput("Give the unit price and how many units.")
      }
      fullPrice = unit * quantity / 1_000
    }
    let depositBps = input.depositBps.map(\.value) ?? existing.flatMap { goals[$0].depositBps }
    if let bps = depositBps, !(1...10_000).contains(bps) { throw .invalidInput("The deposit share must be 0.01% to 100%.") }
    let target = depositBps.map { fullPrice * Int64($0) / 10_000 } ?? fullPrice
    let saved = existing.map { goals[$0].saved.minor } ?? 0
    let rate = existing.map { goals[$0].monthlySavingRate.minor } ?? (plan.savings.mode == .fixed ? plan.savings.value : 0)
    let targetDate: String? = switch input.targetDate {
    case nil: existing.flatMap { goals[$0].targetDate }
    case .null?: nil
    case .value(let date)?: date
    }
    var projected: String?
    if rate > 0 {
      let months = max((target - saved + rate - 1) / rate, 0)
      projected = today.adding(days: Int(months) * 30).description
    }
    let money = { (minor: Int64) in Money(minor: minor, currency: goalCurrency) }
    let goal = GoalView(
      id: input.id ?? nextId("31"), name: name, target: money(target), fullPrice: money(fullPrice), saved: money(saved),
      progressBps: target > 0 ? Int(min(saved * 10_000 / target, 10_000)) : 0, monthlySavingRate: money(rate),
      projectedDate: projected, targetDate: targetDate,
      onTrack: targetDate.flatMap { date in projected.map { $0 <= date } },
      explanation: rate > 0
        ? "At \(MoneyFormatter.formatWhole(money(rate))) a month you reach it around \(projected ?? "")."
        : "Save towards it to see when you'll reach it.",
      unitLabel: input.unitLabel, unitPrice: input.unitPriceMinor.map(money), quantityMilli: input.quantityMilli,
      depositBps: depositBps)
    if let existing { goals[existing] = goal } else { goals.append(goal) }
  }

  private mutating func setHolding(_ input: HoldingInput) throws(APIError) {
    let name = try Self.label(input.name, what: "Name", max: 80)
    let existing = input.id.flatMap { id in holdings.firstIndex { $0.id == id } }
    if input.id != nil, existing == nil { throw .notFound("No holding \(input.id ?? "").") }
    if input.closed == true {
      if let existing { holdings.remove(at: existing) }
      return
    }
    let accountId: String
    if let given = input.accountId {
      guard accounts.first(where: { $0.id == given })?.kind == .investment else {
        throw .invalidInput("Holdings live on an investment place.")
      }
      accountId = given
    } else if let existing {
      accountId = holdings[existing].accountId
    } else {
      accountId = try createAccount(
        CreateAccountInput(kind: .investment, name: name, currency: input.currency ?? currency)).id
    }
    let value = input.manualValueMinor ?? input.principalMinor ?? existing.map { holdings[$0].value.minor } ?? 0
    let cost = input.principalMinor ?? existing.map { holdings[$0].costBasis.minor } ?? value
    let holdingCurrency = input.currency ?? currency
    let money = { (minor: Int64) in Money(minor: minor, currency: holdingCurrency) }
    let holding = HoldingView(
      id: input.id ?? nextId("41"), accountId: accountId, kind: input.kind, name: name, value: money(value),
      costBasis: money(cost), gain: money(value - cost), priceAsOf: input.valuedOn ?? input.startDate ?? today.description,
      priceStale: false, maturityDate: input.maturityDate,
      daysToMaturity: input.maturityDate.flatMap(LocalDate.init).map { today.days(until: $0) },
      detail: input.rateBps.map { "\(MoneyFormatter.format(money(cost))) at \($0 / 100).\(String(format: "%02d", $0 % 100))%" }
        ?? MoneyFormatter.format(money(value)))
    if let existing { holdings[existing] = holding } else { holdings.append(holding) }
  }

  private mutating func setProject(_ input: SetPlanInput.Project) throws(APIError) {
    let name = try Self.label(input.name, what: "Name", max: 80)
    let existing = input.id.flatMap { id in plan.projects.firstIndex { $0.id == id } }
    if input.id != nil, existing == nil { throw .notFound("No project \(input.id ?? "").") }
    let budget: Money? = switch input.budgetMinor {
    case nil: existing.flatMap { plan.projects[$0].budget }
    case .null?: nil
    case .value(let minor)?: Money(minor: minor, currency: currency)
    }
    if let budget, budget.minor < 0 { throw .invalidInput("A budget must be zero or more.") }
    let project = PlanView.Project(
      id: input.id ?? nextId("51"), name: name, status: input.status ?? existing.map { plan.projects[$0].status } ?? .active,
      budget: budget, spent: existing.map { plan.projects[$0].spent } ?? Money(minor: 0, currency: currency))
    if let existing { plan.projects[existing] = project } else { plan.projects.append(project) }
  }
}
