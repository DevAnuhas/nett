import Foundation

/// Synthetic data for previews, UI work and tests (docs/ios/ARCHITECTURE.md §9). Every screen has
/// something to show: accounts of every kind and freshness, question groups and singles, three
/// weeks of timeline with SMS / statement / receipt evidence, people, the plan, goals, holdings,
/// rules, devices, agents and the audit log. Merchants, names and numbers are invented in the style
/// of docs/bank-formats.md; nothing here is real.
///
/// `MockNettAPI` serves and mutates this data; `SampleData.home`, `.reviewQueue`, `.planScreen`
/// and the other preview values (SamplePreviews.swift) are fresh copies of its starting state.
public enum SampleData {
  /// The mock's "now": Thursday 3 Dec 2026, 10:30 in Colombo.
  public static let now = Date(timeIntervalSince1970: 1_796_274_000)
  /// The owner's time zone.
  public static let timeZoneIdentifier = "Asia/Colombo"
  public static let currency = "LKR"

  /// A synthetic UUID: `uuid("a1", 7)` is `a1000000-0000-4000-8000-000000000007`.
  public static func uuid(_ prefix: String, _ serial: Int) -> String {
    let head = prefix + String(repeating: "0", count: max(8 - prefix.count, 0))
    let digits = String(serial)
    return "\(head)-0000-4000-8000-" + String(repeating: "0", count: max(12 - digits.count, 0)) + digits
  }

  /// Ids of the sample objects tests and previews refer to.
  public enum Ids {
    public static let user = uuid("01", 1)
    // Places (a1)
    public static let comBank = uuid("a1", 1)
    public static let sampath = uuid("a1", 2)
    public static let cash = uuid("a1", 3)
    public static let comBankCredit = uuid("a1", 5)
    public static let genie = uuid("a1", 6)
    public static let moneyMarket = uuid("a1", 9)
    public static let fixedDeposit = uuid("a1", 10)
    public static let oldSavings = uuid("a1", 11)
    public static let unassigned = uuid("a1", 20)
    // Categories and income sources (b1)
    public static let groceries = uuid("b1", 1)
    public static let eatingOut = uuid("b1", 2)
    public static let transport = uuid("b1", 3)
    public static let utilities = uuid("b1", 4)
    public static let rent = uuid("b1", 5)
    public static let subscriptions = uuid("b1", 6)
    public static let health = uuid("b1", 7)
    public static let shopping = uuid("b1", 8)
    public static let gifts = uuid("b1", 9)
    public static let bankFees = uuid("b1", 15)
    public static let cashUntracked = uuid("b1", 16)
    public static let uncategorised = uuid("b1", 20)
    public static let salary = uuid("b1", 10)
    public static let interest = uuid("b1", 11)
    public static let otherIncome = uuid("b1", 12)
    // People (c1)
    public static let ama = uuid("c1", 1)
    public static let kamal = uuid("c1", 2)
    public static let nimal = uuid("c1", 3)
    // Plan
    public static let cycle = uuid("c2", 1)
    public static let homeOffice = uuid("51", 1)
    public static let waterBill = uuid("61", 1)
    public static let laptopGoal = uuid("31", 1)
    public static let goldGoal = uuid("31", 2)
    public static let moneyMarketHolding = uuid("41", 1)
    public static let fixedDepositHolding = uuid("41", 2)
    // Imports, devices, agents
    public static let novemberImport = uuid("11", 1)
    public static let heldImport = uuid("11", 2)
    public static let thisPhone = uuid("21", 1)
    public static let oldPhone = uuid("21", 2)
    public static let laptopToken = uuid("91", 1)
    public static let assistantGrant = uuid("92", 1)
    // Rules (f1)
    public static let supermarketRule = uuid("f1", 1)
    public static let powerRule = uuid("f1", 2)
    public static let bookshopRule = uuid("f1", 3)
  }

  static let timeZone = TimeZone(identifier: timeZoneIdentifier) ?? TimeZone(secondsFromGMT: 19_800) ?? .gmt
  static let today = LocalDate(containing: now, in: timeZone)

  static func lkr(_ minor: Int64) -> Money { Money(minor: minor, currency: currency) }

  /// The date `daysAgo` days before the sample's today, as the API sends it.
  static func date(daysAgo: Int) -> String { today.adding(days: -daysAgo).description }

  /// An instant on that date at a Colombo wall-clock time.
  static func instant(daysAgo: Int, hour: Int, minute: Int) -> Date {
    let day = today.adding(days: -daysAgo)
    let seconds = Int64(day.daysSinceEpoch) * 86_400 + Int64(hour * 3_600 + minute * 60) - 19_800
    return Date(timeIntervalSince1970: TimeInterval(seconds))
  }

  // MARK: - Categories, income sources, people

  /// As the server lists them (`GET /v1/accounts`): the owner's own (`systemRole` nil) and the ones
  /// nett makes. Pickers leave out "Cash, untracked" and "Uncategorised" (`PickerLists`).
  static let categories: [NamedPlace] = [
    NamedPlace(id: Ids.groceries, name: "Groceries"),
    NamedPlace(id: Ids.eatingOut, name: "Eating out"),
    NamedPlace(id: Ids.transport, name: "Transport"),
    NamedPlace(id: Ids.utilities, name: "Utilities"),
    NamedPlace(id: Ids.rent, name: "Rent"),
    NamedPlace(id: Ids.subscriptions, name: "Subscriptions"),
    NamedPlace(id: Ids.health, name: "Health"),
    NamedPlace(id: Ids.shopping, name: "Shopping"),
    NamedPlace(id: Ids.gifts, name: "Gifts"),
    NamedPlace(id: Ids.bankFees, name: "Bank fees", systemRole: .bankFees),
    NamedPlace(id: Ids.cashUntracked, name: "Cash, untracked", systemRole: .cashUntracked),
    NamedPlace(id: Ids.uncategorised, name: "Uncategorised", systemRole: .uncategorised),
  ]

  static let incomeSources: [NamedPlace] = [
    NamedPlace(id: Ids.salary, name: "Salary"),
    NamedPlace(id: Ids.interest, name: "Interest", systemRole: .interest),
    NamedPlace(id: Ids.otherIncome, name: "Other income", systemRole: .otherIncome),
  ]

  static let personRefs: [NamedRef] = [
    NamedRef(id: Ids.ama, name: "Ama"),
    NamedRef(id: Ids.kamal, name: "Kamal"),
    NamedRef(id: Ids.nimal, name: "Nimal"),
  ]

  /// Any category, income source or person by id.
  static func name(of id: String) -> String? {
    (categories.map(\.ref) + incomeSources.map(\.ref) + personRefs).first { $0.id == id }?.name
  }

  // MARK: - Places

  static let startingAccounts: [AccountSummary] = [
    AccountSummary(
      id: Ids.comBank, kind: .bank, name: "ComBank debit", currency: currency, bankCode: "combank",
      numberMasked: "#1234", isSpendable: true, balances: [lkr(14_250_050)],
      verification: AccountVerification(
        verifiedAsOf: date(daysAgo: 5), verifiedBalance: lkr(15_000_000), pendingCount: 0,
        estimatedSince: date(daysAgo: 4), balanceKnown: true)),
    AccountSummary(
      id: Ids.sampath, kind: .bank, name: "Sampath savings", currency: currency, bankCode: "sampath",
      numberMasked: "AC **0001", isSpendable: true, balances: [lkr(-452_000)],
      verification: AccountVerification(
        verifiedAsOf: nil, verifiedBalance: nil, pendingCount: 0, estimatedSince: date(daysAgo: 21),
        balanceKnown: false)),
    AccountSummary(
      id: Ids.comBankCredit, kind: .creditCard, name: "ComBank credit", currency: currency, bankCode: "combank",
      numberMasked: "8000000001", isSpendable: false, balances: [lkr(-4_567_800)],
      verification: AccountVerification(
        verifiedAsOf: date(daysAgo: 13), verifiedBalance: lkr(-3_200_000), pendingCount: 0,
        estimatedSince: date(daysAgo: 12), balanceKnown: true)),
    AccountSummary(
      id: Ids.cash, kind: .cash, name: "Cash", currency: currency, systemRole: .cashWallet, isSpendable: true,
      balances: [lkr(450_000)], lastCountedOn: date(daysAgo: 9)),
    AccountSummary(
      id: Ids.genie, kind: .wallet, name: "Genie", currency: currency, bankCode: "genie", isSpendable: true,
      balances: [lkr(125_000)]),
    AccountSummary(
      id: Ids.moneyMarket, kind: .investment, name: "Sample Money Market Fund", currency: currency,
      isSpendable: false, icon: "chart.line.uptrend.xyaxis", balances: [lkr(51_234_567)],
      valueAsOf: date(daysAgo: 13)),
    AccountSummary(
      id: Ids.fixedDeposit, kind: .investment, name: "Sample fixed deposit", currency: currency, isSpendable: false,
      icon: "lock.fill", balances: [lkr(101_850_000)], valueAsOf: date(daysAgo: 2)),
    AccountSummary(
      id: Ids.oldSavings, kind: .bank, name: "Old NTB savings", currency: currency, bankCode: "ntb",
      isSpendable: false, archived: true, balances: [lkr(0)],
      verification: AccountVerification(
        verifiedAsOf: "2026-06-30", verifiedBalance: lkr(0), pendingCount: 0, estimatedSince: nil,
        balanceKnown: true)),
  ]

  /// Where a receipt with no paying account waits for its card line (`unassigned_payment`).
  static let unassignedName = "Unassigned payment"

  static let startingPeople: [PersonBalance] = [
    PersonBalance(personId: Ids.ama, name: "Ama", balances: [lkr(200_000)], lastActivity: date(daysAgo: 4)),
    PersonBalance(personId: Ids.kamal, name: "Kamal", balances: [lkr(-150_000)], lastActivity: date(daysAgo: 15)),
    PersonBalance(personId: Ids.nimal, name: "Nimal", balances: [], lastActivity: "2026-09-14"),
  ]

  // MARK: - Profile

  static let startingProfile = ProfileView(
    userId: Ids.user, email: "owner@example.invalid", displayName: "Dilani", baseCurrency: currency,
    timeZone: timeZoneIdentifier, pushThresholdMajor: 5_000, digestHour: 20, cashCheckWeekday: 0,
    onboarding: OnboardingState(
      accountsDone: true, shortcutDone: true, firstImportDone: true, agentDone: false, dismissed: true,
      continued: SetupSteps(accountsDone: true, shortcutDone: true, firstImportDone: true, agentDone: false)),
    isDemo: false, trackFrom: "2026-08-01", aiEnabled: true, aiConsent: nil, aiConsented: false,
    aiDisclosureVersion: AIDisclosure.current.version)

  // MARK: - What Nett remembers (previews and tests; the mock starts with none)

  /// Two remembered facts, newest first: one with a split that fills in, one context only.
  /// Synthetic merchants and people.
  public static let memoryFacts: [MemoryFact] = [
    MemoryFact(
      id: uuid("f1", 2), fact: "Kottu Corner is split equally with Ama.",
      originalWords: "kottu with ama, she pays me back half",
      merchant: MerchantIdentity(key: "KOTTU CORNER", label: "Kottu Corner"),
      people: [MemoryFact.Person(personId: Ids.ama, name: "Ama")],
      split: RememberedSplit(
        category: NamedCategory(id: Ids.eatingOut, name: "Eating out"), myWeight: 1,
        shares: [RememberedSplit.Share(personId: Ids.ama, name: "Ama", weight: 1)]),
      source: MemoryFact.Source(transactionId: uuid("e1", 4), proposalId: uuid("e2", 2), date: "2026-11-28"),
      createdAt: "2026-11-28T14:05:00.000Z", updatedAt: "2026-11-28T14:05:00.000Z"),
    MemoryFact(
      id: uuid("f1", 1), fact: "Kamal pays the water bill and I pay him back.",
      originalWords: "water bill is kamal's, I pay him back", merchant: nil,
      people: [MemoryFact.Person(personId: Ids.kamal, name: "Kamal")], split: nil,
      source: MemoryFact.Source(transactionId: uuid("e1", 2), proposalId: uuid("e2", 1), date: "2026-11-12"),
      createdAt: "2026-11-12T09:30:00.000Z", updatedAt: "2026-11-12T09:30:00.000Z"),
  ]

  // MARK: - Plan, goals, holdings

  static let cycleStart = date(daysAgo: 8)
  static let cycleEnd = today.adding(days: 21).description

  static let startingPlan = PlanView(
    savings: PlanView.Savings(mode: .fixed, value: 5_000_000, fromAccountId: Ids.comBank, toAccountId: Ids.sampath),
    reserved: lkr(2_500_000),
    defaultCycleDays: 30,
    incomeProfiles: [
      PlanView.IncomeProfile(
        accountId: Ids.salary, name: "Salary", isSalary: true, payerPattern: "SAMPLE EMPLOYER",
        expected: lkr(25_000_000), expectedDay: 25),
    ],
    caps: [
      PlanView.Cap(categoryId: Ids.groceries, name: "Groceries", cap: lkr(4_000_000), spent: lkr(0)),
      PlanView.Cap(categoryId: Ids.eatingOut, name: "Eating out", cap: lkr(1_500_000), spent: lkr(0)),
      PlanView.Cap(categoryId: Ids.transport, name: "Transport", cap: lkr(2_000_000), spent: lkr(0)),
    ],
    sharedBills: [
      PlanView.SharedBill(
        id: Ids.waterBill, name: "Water", matchPattern: "SAMPLE WATER BOARD", accountId: nil,
        myCategoryId: Ids.utilities, myWeight: 1, shares: [PersonShare(personId: Ids.ama, weight: 1)], active: true,
        hitCount: 2),
    ],
    projects: [
      PlanView.Project(id: Ids.homeOffice, name: "Home office", status: .active, budget: lkr(15_000_000), spent: lkr(0)),
    ])

  static let startingGoals: [GoalView] = [
    GoalView(
      id: Ids.laptopGoal, name: "Laptop", target: lkr(45_000_000), fullPrice: lkr(45_000_000), saved: lkr(12_000_000),
      progressBps: 2_666, monthlySavingRate: lkr(4_500_000), projectedDate: "2027-07-31", targetDate: "2027-09-30",
      onTrack: true, explanation: "At Rs 45,000 a month you reach it in Jul 2027, before your target in Sep."),
    GoalView(
      id: Ids.goldGoal, name: "Gold", target: lkr(37_000_000), fullPrice: lkr(37_000_000), saved: lkr(9_000_000),
      progressBps: 2_432, monthlySavingRate: lkr(1_000_000), projectedDate: nil, targetDate: "2027-04-30",
      onTrack: false, explanation: "At Rs 10,000 a month you won't reach it by Apr 2027.", unitLabel: "sovereign",
      unitPrice: lkr(18_500_000), quantityMilli: 2_000),
  ]

  static let startingHoldings: [HoldingView] = [
    HoldingView(
      id: Ids.moneyMarketHolding, accountId: Ids.moneyMarket, kind: .mmf, name: "Sample Money Market Fund",
      value: lkr(51_234_567), costBasis: lkr(50_000_000), gain: lkr(1_234_567), priceAsOf: date(daysAgo: 13),
      priceStale: true, maturityDate: nil, daysToMaturity: nil,
      detail: "14,450.123456 units x Rs 35.4567 (\(shortDate(daysAgo: 13)))"),
    HoldingView(
      id: Ids.fixedDepositHolding, accountId: Ids.fixedDeposit, kind: .fixedDeposit, name: "Sample fixed deposit",
      value: lkr(101_850_000), costBasis: lkr(100_000_000), gain: lkr(1_850_000), priceAsOf: date(daysAgo: 2),
      priceStale: false, maturityDate: today.adding(days: 180).description, daysToMaturity: 180,
      detail: "Rs 1,000,000.00 at 9.00% from 1 Jun 2026"),
  ]

  static func shortDate(daysAgo: Int) -> String {
    let months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
    let day = today.adding(days: -daysAgo)
    return "\(day.day) \(months[day.month - 1])"
  }

  // MARK: - Devices, agents, audit

  static let startingDevices: [DeviceView] = [
    DeviceView(
      id: Ids.thisPhone, name: "iPhone 14 Pro", tokenPrefix: "nett_dv_4f2a", createdAt: instant(daysAgo: 32, hour: 9, minute: 0),
      lastUsedAt: instant(daysAgo: 0, hour: 9, minute: 58), smsCount: 42),
    DeviceView(
      id: Ids.oldPhone, name: "iPhone 11", tokenPrefix: "nett_dv_91be", createdAt: instant(daysAgo: 120, hour: 9, minute: 0),
      lastUsedAt: instant(daysAgo: 33, hour: 18, minute: 2), revokedAt: instant(daysAgo: 32, hour: 9, minute: 1),
      smsCount: 310),
  ]

  static let startingTokens: [AgentTokenView] = [
    AgentTokenView(
      id: Ids.laptopToken, name: "Laptop agent", scope: .read, tokenPrefix: "nett_at_ab12",
      createdAt: instant(daysAgo: 32, hour: 8, minute: 0), lastUsedAt: instant(daysAgo: 1, hour: 21, minute: 13)),
  ]

  static let startingGrants: [OAuthGrantView] = [
    OAuthGrantView(
      id: Ids.assistantGrant, clientId: "sample-assistant", clientName: "Sample Assistant", scope: .readWrite,
      createdAt: instant(daysAgo: 28, hour: 8, minute: 0), lastUsedAt: instant(daysAgo: 2, hour: 7, minute: 45)),
  ]

  static let startingAudit: [AuditEntryView] = {
    let rows: [(Int, Int, ActorType, String?, String, String?, AuditOutcome)] = [
      (1_000, 32, .web, "Nett for iPhone", "app.create_device", "device", .ok),
      (1_001, 28, .oauth, "Sample Assistant", "mcp.get_balances", nil, .ok),
      (1_002, 14, .device, "iPhone 14 Pro", "ingest.sms", "original", .ok),
      (1_003, 9, .web, "Nett on the web", "web.record_cash_count", "cash_count", .ok),
      (1_004, 2, .agentToken, "Laptop agent", "mcp.add_transaction", nil, .denied),
      (1_005, 1, .web, "Nett on the web", "web.import_statement", "statement_import", .ok),
      (1_006, 1, .system, nil, "system.never_posted_sweep", nil, .ok),
    ]
    // Newest first, as the API lists them.
    return rows.reversed().map { row in
      AuditEntryView(
        id: Int64(row.0), at: instant(daysAgo: row.1, hour: 9, minute: 0), actorType: row.2, actorLabel: row.3,
        action: row.4, targetType: row.5, targetId: nil, outcome: row.6)
    }
  }()

  // MARK: - Rules

  /// Two active rules (with the timeline rows they filed) and one undone rule.
  static func startingRules(transactions: [TransactionDetail]) -> [RuleView] {
    let filed = { (ruleId: String) in transactions.filter { $0.rule?.id == ruleId } }
    let lastHit = { (ruleId: String) in filed(ruleId).compactMap(\.occurredAt).max() }
    return [
      RuleView(
        id: Ids.supermarketRule, summary: supermarketRuleSummary, matchField: .merchant, matchOp: .equals,
        pattern: "SAMPLE SUPERMARKET", direction: .debit, action: .classify(.categorize(categoryId: Ids.groceries)),
        hitCount: filed(Ids.supermarketRule).count, lastHitAt: lastHit(Ids.supermarketRule), active: true,
        createdVia: .answer, createdAt: instant(daysAgo: 40, hour: 20, minute: 0)),
      RuleView(
        id: Ids.powerRule, summary: powerRuleSummary, accountId: Ids.comBank, matchField: .description, matchOp: .contains,
        pattern: "SAMPLE POWER", direction: .debit, action: .classify(.categorize(categoryId: Ids.utilities)),
        hitCount: filed(Ids.powerRule).count, lastHitAt: lastHit(Ids.powerRule), active: true, createdVia: .manual,
        createdAt: instant(daysAgo: 60, hour: 20, minute: 0)),
      RuleView(
        id: Ids.bookshopRule, summary: #"Merchant equals "SAMPLE BOOKSHOP" -> Gifts"#, matchField: .merchant,
        matchOp: .equals, pattern: "SAMPLE BOOKSHOP", direction: .any, action: .classify(.categorize(categoryId: Ids.gifts)),
        hitCount: 0, active: false, createdVia: .answer, createdAt: instant(daysAgo: 30, hour: 20, minute: 0),
        undoneAt: instant(daysAgo: 30, hour: 20, minute: 1)),
    ]
  }

  // MARK: - Imports

  static let startingImports: [ImportResult] = [
    ImportResult(
      importId: Ids.heldImport, status: .held, account: NamedRef(id: Ids.sampath, name: "Sampath savings"),
      bankCode: "sampath", format: "sampath-xlsx-v1", periodStart: date(daysAgo: 32), periodEnd: date(daysAgo: 3),
      opening: lkr(15_000), closing: lkr(9_985_000), ledgerClosing: lkr(10_015_000), difference: lkr(-30_000),
      selfCheck: SelfCheckResult(ok: true, rowsChecked: 42),
      heldReason: .closingMismatch(
        .init(
          message: "The statement closes at Rs 99,850.00 but Nett has Rs 100,150.00: Rs 300.00 doesn't add up.",
          statementClosing: lkr(9_985_000), ledgerClosing: lkr(10_015_000), difference: lkr(-30_000),
          suspects: [])),
      createdAt: instant(daysAgo: 1, hour: 15, minute: 45)),
    ImportResult(
      importId: Ids.novemberImport, status: .reconciled, account: NamedRef(id: Ids.comBank, name: "ComBank debit"),
      bankCode: "combank", format: "combank-csv-v1", periodStart: date(daysAgo: 32), periodEnd: date(daysAgo: 5),
      opening: lkr(1_200_000), closing: lkr(15_000_000), ledgerClosing: lkr(15_000_000), difference: lkr(0),
      selfCheck: SelfCheckResult(ok: true, rowsChecked: 61),
      summary: ImportSummary(
        rows: 61, skippedDuplicates: 2, matchedEstimates: 48, created: 11, feeLines: 3, transfersPaired: 2,
        refundsLinked: 1, fxReplaced: 1, questionsRaised: 4),
      verifiedAsOf: date(daysAgo: 5), createdAt: instant(daysAgo: 1, hour: 15, minute: 30)),
    ImportResult(
      importId: creditImportId, status: .reconciled, account: NamedRef(id: Ids.comBankCredit, name: "ComBank credit"),
      bankCode: "combank", format: "combank-credit-csv-v1", periodStart: date(daysAgo: 43), periodEnd: date(daysAgo: 13),
      opening: lkr(-1_850_000), closing: lkr(-3_200_000), ledgerClosing: lkr(-3_200_000), difference: lkr(0),
      selfCheck: SelfCheckResult(ok: true, rowsChecked: 18),
      summary: ImportSummary(rows: 18, matchedEstimates: 15, created: 3, refundsLinked: 1),
      verifiedAsOf: date(daysAgo: 13), createdAt: instant(daysAgo: 12, hour: 19, minute: 0)),
  ]
}
