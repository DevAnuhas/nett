import Foundation

// Cash, people, shared bills and planning: packages/server/src/contracts.ts, with SetPlanInput's
// field shapes as packages/mcp/src/plan-input.ts validates them. `SetPlanInput` is a tagged union
// keyed on `section`.

/// `POST /v1/cash-counts` (`RecordCashCountInput`).
public struct RecordCashCountInput: Codable, Hashable, Sendable {
  /// >= 0.
  public var countedMinor: Int64
  /// Default: the cash wallet.
  public var accountId: String?

  public init(countedMinor: Int64, accountId: String? = nil) {
    self.countedMinor = countedMinor
    self.accountId = accountId
  }
}

/// `CashCountResult`.
public struct CashCountResult: Codable, Hashable, Sendable {
  public var countId: String
  public var expected: Money
  public var counted: Money
  /// expected − counted. Positive = untracked spending, posted as one 'Cash, untracked' line.
  public var gap: Money
  public var transactionId: String?

  public init(countId: String, expected: Money, counted: Money, gap: Money, transactionId: String?) {
    self.countId = countId
    self.expected = expected
    self.counted = counted
    self.gap = gap
    self.transactionId = transactionId
  }
}

/// `POST /v1/people/settle` (`SettlePersonInput`).
public struct SettlePersonInput: Codable, Hashable, Sendable {
  public var personId: String
  /// Positive.
  public var amount: Money
  public var direction: SettleDirection
  /// Bank, cash or wallet where the money moved.
  public var accountId: String
  public var date: String?
  public var note: String?

  public init(
    personId: String, amount: Money, direction: SettleDirection, accountId: String, date: String? = nil,
    note: String? = nil
  ) {
    self.personId = personId
    self.amount = amount
    self.direction = direction
    self.accountId = accountId
    self.date = date
    self.note = note
  }
}

/// A shared bill template (`SharedBillTemplateInput`): matching payments split with people.
public struct SharedBillTemplateInput: Codable, Hashable, Sendable {
  public var id: String?
  public var name: String
  public var matchPattern: String
  /// nil = leave; `.null` = any account.
  public var accountId: Nullable<String>?
  public var myCategoryId: String
  public var myWeight: Int
  public var shares: [PersonShare]
  public var active: Bool?

  public init(
    id: String? = nil, name: String, matchPattern: String, accountId: Nullable<String>? = nil,
    myCategoryId: String, myWeight: Int, shares: [PersonShare], active: Bool? = nil
  ) {
    self.id = id
    self.name = name
    self.matchPattern = matchPattern
    self.accountId = accountId
    self.myCategoryId = myCategoryId
    self.myWeight = myWeight
    self.shares = shares
    self.active = active
  }
}

/// The hero number and its cycle (`SafeToSpend`).
public struct SafeToSpend: Codable, Hashable, Sendable {
  public struct Savings: Codable, Hashable, Sendable {
    public var proposed: Money
    public var status: SavingsStatus

    public init(proposed: Money, status: SavingsStatus) {
      self.proposed = proposed
      self.status = status
    }
  }

  public struct Cycle: Codable, Hashable, Sendable {
    public var id: String?
    public var startsOn: String
    public var endsOn: String
    /// Including today.
    public var daysLeft: Int
    public var income: Money?
    public var savings: Savings?
    public var reserved: Money
    /// Excludes project-tagged spending, transfers and asset moves.
    public var spentPersonal: Money
    public var spentToday: Money
    /// Pool − spent.
    public var remaining: Money

    public init(
      id: String?, startsOn: String, endsOn: String, daysLeft: Int, income: Money?, savings: Savings?,
      reserved: Money, spentPersonal: Money, spentToday: Money, remaining: Money
    ) {
      self.id = id
      self.startsOn = startsOn
      self.endsOn = endsOn
      self.daysLeft = daysLeft
      self.income = income
      self.savings = savings
      self.reserved = reserved
      self.spentPersonal = spentPersonal
      self.spentToday = spentToday
      self.remaining = remaining
    }
  }

  /// The hero number. Never negative; see `overBy`.
  public var today: Money
  public var overBy: Money?
  public var cycle: Cycle?
  /// No cycle yet (no income seen): the number is based on the spendable balance.
  public var provisional: Bool
  public var spendableBalance: Money
  /// One plain sentence.
  public var explanation: String

  public init(
    today: Money, overBy: Money?, cycle: Cycle?, provisional: Bool, spendableBalance: Money, explanation: String
  ) {
    self.today = today
    self.overBy = overBy
    self.cycle = cycle
    self.provisional = provisional
    self.spendableBalance = spendableBalance
    self.explanation = explanation
  }
}

/// `GET /v1/spending` query (`SpendingQuery`).
public struct SpendingQuery: Codable, Hashable, Sendable {
  /// Default: the current cycle's start (or the month's).
  public var from: String?
  public var to: String?
  /// Default `category`.
  public var groupBy: SpendingGroupBy?
  /// Default false (personal view).
  public var includeProjects: Bool?

  public init(from: String? = nil, to: String? = nil, groupBy: SpendingGroupBy? = nil, includeProjects: Bool? = nil) {
    self.from = from
    self.to = to
    self.groupBy = groupBy
    self.includeProjects = includeProjects
  }
}

/// `SpendingReport`.
public struct SpendingReport: Codable, Hashable, Sendable {
  public struct Group: Codable, Hashable, Sendable, Identifiable {
    public var key: String
    public var label: String
    public var total: Money
    public var count: Int
    public var cap: Money?
    /// Basis points of the cap used (10000 = all of it).
    public var capUsedBps: Int?

    public var id: String { key }

    public init(key: String, label: String, total: Money, count: Int, cap: Money? = nil, capUsedBps: Int? = nil) {
      self.key = key
      self.label = label
      self.total = total
      self.count = count
      self.cap = cap
      self.capUsedBps = capUsedBps
    }
  }

  public var from: String
  public var to: String
  public var currency: String
  public var total: Money
  public var groups: [Group]

  public init(from: String, to: String, currency: String, total: Money, groups: [Group]) {
    self.from = from
    self.to = to
    self.currency = currency
    self.total = total
    self.groups = groups
  }
}

/// The plan (`PlanView`).
public struct PlanView: Codable, Hashable, Sendable {
  public struct Savings: Codable, Hashable, Sendable {
    public var mode: SavingsMode
    /// Minor units (`fixed`) or basis points of income (`percent`).
    public var value: Int64
    public var fromAccountId: String?
    public var toAccountId: String?

    public init(mode: SavingsMode, value: Int64, fromAccountId: String?, toAccountId: String?) {
      self.mode = mode
      self.value = value
      self.fromAccountId = fromAccountId
      self.toAccountId = toAccountId
    }
  }

  public struct IncomeProfile: Codable, Hashable, Sendable, Identifiable {
    public var accountId: String
    public var name: String
    public var isSalary: Bool
    public var payerPattern: String?
    public var expected: Money?
    public var expectedDay: Int?

    public var id: String { accountId }

    public init(
      accountId: String, name: String, isSalary: Bool, payerPattern: String?, expected: Money?, expectedDay: Int?
    ) {
      self.accountId = accountId
      self.name = name
      self.isSalary = isSalary
      self.payerPattern = payerPattern
      self.expected = expected
      self.expectedDay = expectedDay
    }
  }

  public struct Cap: Codable, Hashable, Sendable, Identifiable {
    public var categoryId: String
    public var name: String
    public var cap: Money
    public var spent: Money

    public var id: String { categoryId }

    public init(categoryId: String, name: String, cap: Money, spent: Money) {
      self.categoryId = categoryId
      self.name = name
      self.cap = cap
      self.spent = spent
    }
  }

  /// `SharedBillTemplateInput & { id: string; hitCount: number }`, flattened.
  public struct SharedBill: Codable, Hashable, Sendable, Identifiable {
    public var id: String
    public var name: String
    public var matchPattern: String
    public var accountId: String?
    public var myCategoryId: String
    public var myWeight: Int
    public var shares: [PersonShare]
    public var active: Bool?
    public var hitCount: Int

    public init(
      id: String, name: String, matchPattern: String, accountId: String?, myCategoryId: String, myWeight: Int,
      shares: [PersonShare], active: Bool?, hitCount: Int
    ) {
      self.id = id
      self.name = name
      self.matchPattern = matchPattern
      self.accountId = accountId
      self.myCategoryId = myCategoryId
      self.myWeight = myWeight
      self.shares = shares
      self.active = active
      self.hitCount = hitCount
    }

    /// The template to edit and send back as `SetPlanInput.sharedBill`.
    public var template: SharedBillTemplateInput {
      SharedBillTemplateInput(
        id: id, name: name, matchPattern: matchPattern, accountId: accountId.map { Nullable.value($0) } ?? .null,
        myCategoryId: myCategoryId, myWeight: myWeight, shares: shares, active: active)
    }
  }

  public struct Project: Codable, Hashable, Sendable, Identifiable {
    public var id: String
    public var name: String
    public var status: ProjectStatus
    public var budget: Money?
    public var spent: Money

    public init(id: String, name: String, status: ProjectStatus, budget: Money?, spent: Money) {
      self.id = id
      self.name = name
      self.status = status
      self.budget = budget
      self.spent = spent
    }
  }

  public var savings: Savings
  public var reserved: Money
  public var defaultCycleDays: Int
  public var incomeProfiles: [IncomeProfile]
  public var caps: [Cap]
  public var sharedBills: [SharedBill]
  public var projects: [Project]

  public init(
    savings: Savings, reserved: Money, defaultCycleDays: Int, incomeProfiles: [IncomeProfile], caps: [Cap],
    sharedBills: [SharedBill], projects: [Project]
  ) {
    self.savings = savings
    self.reserved = reserved
    self.defaultCycleDays = defaultCycleDays
    self.incomeProfiles = incomeProfiles
    self.caps = caps
    self.sharedBills = sharedBills
    self.projects = projects
  }
}

/// A goal to save for (`GoalInput`, inside `SetPlanInput.goal`).
public struct GoalInput: Codable, Hashable, Sendable {
  public var id: String?
  public var name: String
  public var currency: String?
  public var targetMode: GoalTargetMode
  public var targetMinor: Int64?
  public var unitLabel: String?
  public var unitPriceMinor: Int64?
  /// Thousandths of a unit (1500 = 1.5 units).
  public var quantityMilli: Int64?
  /// nil = leave; `.null` = no deposit share; `.value(bps)` 1...10000.
  public var depositBps: Nullable<Int>?
  public var fundingAccountIds: [String]?
  public var fundingHoldingIds: [String]?
  /// nil = leave; `.null` = no target date.
  public var targetDate: Nullable<String>?
  public var archived: Bool?

  public init(
    id: String? = nil, name: String, currency: String? = nil, targetMode: GoalTargetMode, targetMinor: Int64? = nil,
    unitLabel: String? = nil, unitPriceMinor: Int64? = nil, quantityMilli: Int64? = nil,
    depositBps: Nullable<Int>? = nil, fundingAccountIds: [String]? = nil, fundingHoldingIds: [String]? = nil,
    targetDate: Nullable<String>? = nil, archived: Bool? = nil
  ) {
    self.id = id
    self.name = name
    self.currency = currency
    self.targetMode = targetMode
    self.targetMinor = targetMinor
    self.unitLabel = unitLabel
    self.unitPriceMinor = unitPriceMinor
    self.quantityMilli = quantityMilli
    self.depositBps = depositBps
    self.fundingAccountIds = fundingAccountIds
    self.fundingHoldingIds = fundingHoldingIds
    self.targetDate = targetDate
    self.archived = archived
  }
}

/// A goal with its progress (`GoalView`).
public struct GoalView: Codable, Hashable, Sendable, Identifiable {
  public var id: String
  public var name: String
  /// After the deposit share.
  public var target: Money
  /// Before the deposit share.
  public var fullPrice: Money
  public var saved: Money
  public var progressBps: Int
  /// Observed over the last 3 cycles (or the plan's savings when there is no history).
  public var monthlySavingRate: Money
  /// Null when the rate is <= 0.
  public var projectedDate: String?
  public var targetDate: String?
  public var onTrack: Bool?
  /// 'At Rs 45,000.00 a month you reach it in Aug 2028.'
  public var explanation: String
  public var unitLabel: String?
  public var unitPrice: Money?
  public var quantityMilli: Int64?
  public var depositBps: Int?

  public init(
    id: String, name: String, target: Money, fullPrice: Money, saved: Money, progressBps: Int,
    monthlySavingRate: Money, projectedDate: String?, targetDate: String?, onTrack: Bool?, explanation: String,
    unitLabel: String? = nil, unitPrice: Money? = nil, quantityMilli: Int64? = nil, depositBps: Int? = nil
  ) {
    self.id = id
    self.name = name
    self.target = target
    self.fullPrice = fullPrice
    self.saved = saved
    self.progressBps = progressBps
    self.monthlySavingRate = monthlySavingRate
    self.projectedDate = projectedDate
    self.targetDate = targetDate
    self.onTrack = onTrack
    self.explanation = explanation
    self.unitLabel = unitLabel
    self.unitPrice = unitPrice
    self.quantityMilli = quantityMilli
    self.depositBps = depositBps
  }
}

/// An investment (`HoldingInput`, inside `SetPlanInput.holding`).
public struct HoldingInput: Codable, Hashable, Sendable {
  public var id: String?
  /// Investment place; created when omitted.
  public var accountId: String?
  public var kind: HoldingKind
  public var name: String
  public var currency: String?
  /// Millionths of a unit.
  public var unitsMicro: Int64?
  public var principalMinor: Int64?
  public var rateBps: Int?
  public var startDate: String?
  public var maturityDate: String?
  public var reminderDays: Int?
  public var manualValueMinor: Int64?
  public var valuedOn: String?
  public var closed: Bool?

  public init(
    id: String? = nil, accountId: String? = nil, kind: HoldingKind, name: String, currency: String? = nil,
    unitsMicro: Int64? = nil, principalMinor: Int64? = nil, rateBps: Int? = nil, startDate: String? = nil,
    maturityDate: String? = nil, reminderDays: Int? = nil, manualValueMinor: Int64? = nil, valuedOn: String? = nil,
    closed: Bool? = nil
  ) {
    self.id = id
    self.accountId = accountId
    self.kind = kind
    self.name = name
    self.currency = currency
    self.unitsMicro = unitsMicro
    self.principalMinor = principalMinor
    self.rateBps = rateBps
    self.startDate = startDate
    self.maturityDate = maturityDate
    self.reminderDays = reminderDays
    self.manualValueMinor = manualValueMinor
    self.valuedOn = valuedOn
    self.closed = closed
  }
}

/// An investment with its value (`HoldingView`).
public struct HoldingView: Codable, Hashable, Sendable, Identifiable {
  public var id: String
  public var accountId: String
  public var kind: HoldingKind
  public var name: String
  /// Market or accrued value today.
  public var value: Money
  /// Sum of ledger lines on the investment place.
  public var costBasis: Money
  public var gain: Money
  public var priceAsOf: String?
  /// MMF price older than 7 days.
  public var priceStale: Bool
  public var maturityDate: String?
  public var daysToMaturity: Int?
  /// '1,234.567890 units x Rs 35.4567 (28 Nov)'.
  public var detail: String

  public init(
    id: String, accountId: String, kind: HoldingKind, name: String, value: Money, costBasis: Money, gain: Money,
    priceAsOf: String?, priceStale: Bool, maturityDate: String?, daysToMaturity: Int?, detail: String
  ) {
    self.id = id
    self.accountId = accountId
    self.kind = kind
    self.name = name
    self.value = value
    self.costBasis = costBasis
    self.gain = gain
    self.priceAsOf = priceAsOf
    self.priceStale = priceStale
    self.maturityDate = maturityDate
    self.daysToMaturity = daysToMaturity
    self.detail = detail
  }
}

/// `GET /v1/plan` (§4.3).
public struct PlanScreen: Codable, Hashable, Sendable {
  public var plan: PlanView
  public var safeToSpend: SafeToSpend
  public var goals: [GoalView]
  public var holdings: [HoldingView]

  public init(plan: PlanView, safeToSpend: SafeToSpend, goals: [GoalView], holdings: [HoldingView]) {
    self.plan = plan
    self.safeToSpend = safeToSpend
    self.goals = goals
    self.holdings = holdings
  }
}

/// `POST /v1/plan`: one section of the plan at a time (`SetPlanInput`, keyed on `section`).
public enum SetPlanInput: Codable, Hashable, Sendable {
  public struct Savings: Codable, Hashable, Sendable {
    public var mode: SavingsMode
    /// Minor units (`fixed`) or basis points of income (`percent`); >= 0.
    public var value: Int64
    public var fromAccountId: String?
    public var toAccountId: String?

    public init(mode: SavingsMode, value: Int64, fromAccountId: String? = nil, toAccountId: String? = nil) {
      self.mode = mode
      self.value = value
      self.fromAccountId = fromAccountId
      self.toAccountId = toAccountId
    }
  }

  public struct Income: Codable, Hashable, Sendable {
    public var accountId: String?
    public var name: String?
    public var isSalary: Bool
    /// nil = leave; `.null` = no payer pattern.
    public var payerPattern: Nullable<String>?
    public var expectedMinor: Nullable<Int64>?
    /// 1...31.
    public var expectedDay: Nullable<Int>?

    public init(
      accountId: String? = nil, name: String? = nil, isSalary: Bool, payerPattern: Nullable<String>? = nil,
      expectedMinor: Nullable<Int64>? = nil, expectedDay: Nullable<Int>? = nil
    ) {
      self.accountId = accountId
      self.name = name
      self.isSalary = isSalary
      self.payerPattern = payerPattern
      self.expectedMinor = expectedMinor
      self.expectedDay = expectedDay
    }
  }

  public struct HoldingPrice: Codable, Hashable, Sendable {
    public var holdingId: String
    /// Millionths of the currency's major unit per unit; > 0.
    public var priceMicro: Int64
    public var asOf: String
    public var source: PriceSource?

    public init(holdingId: String, priceMicro: Int64, asOf: String, source: PriceSource? = nil) {
      self.holdingId = holdingId
      self.priceMicro = priceMicro
      self.asOf = asOf
      self.source = source
    }
  }

  public struct Project: Codable, Hashable, Sendable {
    public var id: String?
    public var name: String
    /// nil = leave; `.null` = no budget.
    public var budgetMinor: Nullable<Int64>?
    public var status: ProjectStatus?

    public init(id: String? = nil, name: String, budgetMinor: Nullable<Int64>? = nil, status: ProjectStatus? = nil) {
      self.id = id
      self.name = name
      self.budgetMinor = budgetMinor
      self.status = status
    }
  }

  public struct SavingsDecisionInput: Codable, Hashable, Sendable {
    public var cycleId: String
    public var decision: SavingsDecision
    public var amountMinor: Int64?

    public init(cycleId: String, decision: SavingsDecision, amountMinor: Int64? = nil) {
      self.cycleId = cycleId
      self.decision = decision
      self.amountMinor = amountMinor
    }
  }

  case savings(Savings)
  case reserved(amountMinor: Int64)
  case income(Income)
  /// `capMinor` nil removes the cap (sent as an explicit `null`).
  case cap(categoryId: String, capMinor: Int64?)
  case sharedBill(SharedBillTemplateInput)
  case goal(GoalInput)
  case holding(HoldingInput)
  case holdingPrice(HoldingPrice)
  case project(Project)
  case savingsDecision(SavingsDecisionInput)
  case unknown(JSONObject)

  /// The `section` tag.
  public var section: String {
    switch self {
    case .savings: "savings"
    case .reserved: "reserved"
    case .income: "income"
    case .cap: "cap"
    case .sharedBill: "shared_bill"
    case .goal: "goal"
    case .holding: "holding"
    case .holdingPrice: "holding_price"
    case .project: "project"
    case .savingsDecision: "savings_decision"
    case .unknown(let object): object["section"]?.stringValue ?? ""
    }
  }

  public init(from decoder: any Decoder) throws {
    let container = try TaggedCoding.container(decoder)
    switch try TaggedCoding.tag("section", in: decoder) {
    case "savings": self = .savings(try Savings(from: decoder))
    case "reserved": self = .reserved(amountMinor: try container.decode(Int64.self, forKey: "amountMinor"))
    case "income": self = .income(try Income(from: decoder))
    case "cap":
      self = .cap(
        categoryId: try container.decode(String.self, forKey: "categoryId"),
        capMinor: try container.decodeIfPresent(Int64.self, forKey: "capMinor"))
    case "shared_bill": self = .sharedBill(try container.decode(SharedBillTemplateInput.self, forKey: "template"))
    case "goal": self = .goal(try container.decode(GoalInput.self, forKey: "goal"))
    case "holding": self = .holding(try container.decode(HoldingInput.self, forKey: "holding"))
    case "holding_price": self = .holdingPrice(try HoldingPrice(from: decoder))
    case "project": self = .project(try container.decode(Project.self, forKey: "project"))
    case "savings_decision": self = .savingsDecision(try SavingsDecisionInput(from: decoder))
    default: self = .unknown(try TaggedCoding.unknown(decoder))
    }
  }

  public func encode(to encoder: any Encoder) throws {
    if case .unknown(let object) = self {
      try TaggedCoding.encodeUnknown(object, to: encoder)
      return
    }
    var container = try TaggedCoding.container(encoder, tag: "section", section)
    switch self {
    case .savings(let payload): try payload.encode(to: encoder)
    case .reserved(let amountMinor): try container.encode(amountMinor, forKey: "amountMinor")
    case .income(let payload): try payload.encode(to: encoder)
    case .cap(let categoryId, let capMinor):
      try container.encode(categoryId, forKey: "categoryId")
      // Required and nullable: null removes the cap.
      try container.encode(capMinor, forKey: "capMinor")
    case .sharedBill(let template): try container.encode(template, forKey: "template")
    case .goal(let goal): try container.encode(goal, forKey: "goal")
    case .holding(let holding): try container.encode(holding, forKey: "holding")
    case .holdingPrice(let payload): try payload.encode(to: encoder)
    case .project(let project): try container.encode(project, forKey: "project")
    case .savingsDecision(let payload): try payload.encode(to: encoder)
    case .unknown: break
    }
  }
}
