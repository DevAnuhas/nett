import Foundation

// Building blocks of the mock's writes: lookups that fail like the server, ledger lines, filing a
// transaction under a classification, saving rules and resolving questions.

extension MockState {
  // MARK: - Validation and lookups

  /// A trimmed, non-empty label of at most `max` characters.
  static func label(_ text: String, what: String, max: Int) throws(APIError) -> String {
    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { throw .invalidInput("\(what) can't be empty.") }
    guard trimmed.count <= max else { throw .invalidInput("\(what) must be \(max) characters or fewer.") }
    return trimmed
  }

  /// Banks and cards take a bank's code, wallets a wallet provider's; nothing else takes one.
  static func checkInstitution(_ code: String?, for kind: AccountKind) throws(APIError) {
    guard let code else { return }
    let institution = SampleData.institutions.first { $0.code == code }
    switch kind {
    case .bank, .creditCard:
      guard institution?.kind == .bank else { throw .invalidInput("\(code) is not a bank nett knows.") }
    case .wallet:
      guard institution?.kind == .wallet else { throw .invalidInput("\(code) is not a wallet nett knows.") }
    default:
      throw .invalidInput("Only banks, cards and wallets belong to an institution.")
    }
  }

  /// A bank, card, cash or wallet place that is not archived.
  func moneyPlace(_ id: String) throws(APIError) -> AccountSummary {
    guard let account = accounts.first(where: { $0.id == id }) else { throw .notFound("No account \(id).") }
    guard [.bank, .creditCard, .cash, .wallet].contains(account.kind), !account.archived else {
      throw .invalidInput("\(account.name) can't hold money moves.")
    }
    return account
  }

  func personRef(_ id: String) throws(APIError) -> NamedRef {
    guard let person = people.first(where: { $0.personId == id }) else { throw .notFound("No person \(id).") }
    return NamedRef(id: person.personId, name: person.name)
  }

  func categoryRef(_ id: String) throws(APIError) -> NamedRef {
    guard let category = categories.first(where: { $0.id == id }) else { throw .notFound("No category \(id).") }
    return category.ref
  }

  // MARK: - Lines and balances

  mutating func line(
    _ accountId: String, _ name: String, _ kind: AccountKind, _ minor: Int64, clear: ClearState? = nil
  ) -> LineView {
    LineView(
      id: nextId("81"), accountId: accountId, accountName: name, accountKind: kind,
      amount: Money(minor: minor, currency: currency), clearState: clear)
  }

  /// Lines for a split of `total` (positive = spent): my weight to the category, the rest owed by
  /// each person, by largest remainder so the parts add up exactly.
  mutating func splitLines(_ split: Split, total: Int64) throws(APIError) -> [LineView] {
    let category = try categoryRef(split.categoryId)
    guard !split.shares.isEmpty, split.myWeight >= 0, split.shares.allSatisfy({ $0.weight >= 1 }) else {
      throw .invalidInput("A split needs at least one person with a weight of 1 or more.")
    }
    let people = try split.shares.map { share throws(APIError) in try personRef(share.personId) }
    let parts = Self.allocate(total, weights: [split.myWeight] + split.shares.map(\.weight))
    var lines = [line(category.id, category.name, .expense, parts[0])]
    for (person, part) in zip(people, parts.dropFirst()) {
      lines.append(line(person.id, person.name, .person, part))
    }
    return lines
  }

  /// Splits `total` by integer weights (largest remainder, ties to the earliest): core's `allocate`.
  static func allocate(_ total: Int64, weights: [Int]) -> [Int64] {
    let sum = Int64(weights.reduce(0, +))
    guard sum > 0 else { return weights.map { _ in 0 } }
    let magnitude = total.magnitude
    var parts = weights.map { Int64(magnitude * UInt64($0) / UInt64(sum)) }
    var left = Int64(magnitude) - parts.reduce(0, +)
    let order = weights.indices.sorted { lhs, rhs in
      let left = magnitude * UInt64(weights[lhs]) % UInt64(sum)
      let right = magnitude * UInt64(weights[rhs]) % UInt64(sum)
      return left == right ? lhs < rhs : left > right
    }
    for index in order where left > 0 && weights[index] > 0 {
      parts[index] += 1
      left -= 1
    }
    return total < 0 ? parts.map { -$0 } : parts
  }

  /// What the server allows: `SPENDABLE_KINDS` (accounts.ts; credit cards never count toward Safe to
  /// spend), `MUST_BE_SETTLED` (archiving), and the place name limit.
  static let spendableKinds: Set<AccountKind> = [.bank, .cash, .wallet]
  static let mustBeSettled: Set<AccountKind> = [.bank, .creditCard, .cash, .wallet, .investment, .person]
  static let maxPlaceName = 80
  static let notSpendable = "Only bank accounts, cash and wallets count toward Safe to spend."

  /// A person's balance moves by a ledger line on them (+ they owe me).
  mutating func adjustPerson(_ personId: String, by minor: Int64, currency: String, on date: String? = nil) {
    guard let index = people.firstIndex(where: { $0.personId == personId }) else { return }
    var balances = people[index].balances
    if let money = balances.firstIndex(where: { $0.currency == currency }) {
      balances[money].minor += minor
    } else {
      balances.append(Money(minor: minor, currency: currency))
    }
    people[index].balances = balances.filter { $0.minor != 0 }
    if let date { people[index].lastActivity = date }
  }

  mutating func adjustBalance(_ accountId: String, by minor: Int64, currency: String) {
    guard let index = accounts.firstIndex(where: { $0.id == accountId }) else { return }
    if let money = accounts[index].balances.firstIndex(where: { $0.currency == currency }) {
      accounts[index].balances[money].minor += minor
    } else {
      accounts[index].balances.append(Money(minor: minor, currency: currency))
    }
  }

  /// Newest purchase date first; a new transaction goes before others on the same day.
  mutating func insert(_ detail: TransactionDetail) {
    let index = transactions.firstIndex { $0.purchaseDate <= detail.purchaseDate } ?? transactions.count
    transactions.insert(detail, at: index)
  }

  // MARK: - Filing

  /// Replaces the transaction's non-money side with `classification`.
  mutating func classify(_ index: Int, as classification: Classification) throws(APIError) {
    let place = transactions[index].lines[0]
    let total = -place.amount.minor
    let counterpart: [LineView]
    let label: String
    switch classification {
    case .categorize(let categoryId):
      let category = try categoryRef(categoryId)
      counterpart = [line(category.id, category.name, .expense, total)]
      label = category.name
      if transactions[index].kind == .transfer { transactions[index].kind = .purchase }
    case .person(let personId):
      let person = try personRef(personId)
      counterpart = [line(person.id, person.name, .person, total)]
      label = place.amount.minor < 0 ? "\(person.name) owes you" : "\(person.name) paid you back"
    case .split(let split):
      counterpart = try splitLines(split, total: total)
      label = "\(SampleData.name(of: split.categoryId) ?? "Split"), split"
      transactions[index].kind = .sharedBill
    case .transfer(let toAccountId):
      let target = try moneyPlace(toAccountId)
      guard target.id != place.accountId else { throw .invalidInput("A transfer needs two different accounts.") }
      counterpart = [line(target.id, target.name, target.kind, total, clear: .pending)]
      label = place.amount.minor < 0 ? "To \(target.name)" : "From \(target.name)"
      transactions[index].kind = .transfer
    case .income(let incomeId):
      guard let income = incomeSources.first(where: { $0.id == incomeId }) else {
        throw .notFound("No income source \(incomeId).")
      }
      counterpart = [line(income.id, income.name, .income, total)]
      label = income.name
      transactions[index].kind = .income
    }
    transactions[index].lines = [place] + counterpart
    transactions[index].counterpartLabel = label
    transactions[index].confidence = 100
  }

  /// Files the transaction under one category (used when a rule is undone).
  mutating func recategorize(_ index: Int, as categoryId: String) {
    let place = transactions[index].lines[0]
    let name = SampleData.name(of: categoryId) ?? "Uncategorised"
    transactions[index].lines = [place, line(categoryId, name, .expense, -place.amount.minor)]
    transactions[index].counterpartLabel = name
    transactions[index].confidence = 50
  }

  /// A classifying answer: files the transaction; with `saveAsRule`, also files every other open
  /// question on the same merchant and saves the rule. Returns the rule and the questions it
  /// resolved on top of the answered one.
  mutating func classifyAnswer(
    _ question: MockQuestion, _ classification: Classification, saveAsRule: Bool
  ) throws(APIError) -> (RuleRef?, [String]) {
    guard let index = transactions.firstIndex(where: { $0.id == question.card.transaction?.id }) else {
      throw .invalidInput("This question isn't about a transaction.")
    }
    let before = transactions[index]
    try classify(index, as: classification)
    guard saveAsRule else { return (nil, []) }
    let others = question.groupKey.map { key in questions.filter { $0.groupKey == key && $0.card.id != question.card.id } } ?? []
    var saved = [before]
    for other in others {
      guard let otherIndex = transactions.firstIndex(where: { $0.id == other.card.transaction?.id }) else { continue }
      saved.append(transactions[otherIndex])
      try classify(otherIndex, as: classification)
    }
    let rule = saveRule(for: before, classification: classification, hits: saved.count)
    for saved in saved {
      if let current = transactions.firstIndex(where: { $0.id == saved.id }) { transactions[current].rule = rule }
    }
    undoRecords[rule.id] = UndoRecord(questions: [question] + others, transactions: saved, taughtGroupKey: nil)
    let otherIds = others.map(\.card.id)
    resolve(otherIds)
    return (rule, otherIds)
  }

  /// The effect of a non-classifying option. Returns a transaction it posted (a cash count's gap),
  /// which the answer reports when the question had none, as the server does.
  @discardableResult
  mutating func apply(_ action: OptionAction, to question: MockQuestion, countedMinor: Int64?) throws(APIError)
    -> String?
  {
    let index = transactions.firstIndex { $0.id == question.card.transaction?.id }
    switch action {
    case .classify(let classification):
      if let index { try classify(index, as: classification) }
    case .assetSale:
      guard let index else { throw .invalidInput("This question isn't about a transaction.") }
      let place = transactions[index].lines[0]
      transactions[index].lines = [place, line(SampleData.Ids.otherIncome, "Asset sales", .income, -place.amount.minor)]
      transactions[index].kind = .assetSale
      transactions[index].counterpartLabel = "Asset sale"
    case .void(let reason):
      if let index { void(index, reason: reason) }
    case .voidTransaction(let transactionId):
      guard let target = transactions.firstIndex(where: { $0.id == transactionId }) else {
        throw .notFound("No transaction \(transactionId).")
      }
      void(target, reason: "Cancelled")
    case .routeAccount(let accountId):
      guard let index else { throw .invalidInput("This question isn't about a transaction.") }
      try route(index, to: moneyPlace(accountId))
    case .newAccount(let kind, let bankCode):
      guard let index else { throw .invalidInput("This question isn't about a transaction.") }
      let institution = SampleData.institutions.first { $0.code == bankCode }?.shortCode ?? bankCode.uppercased()
      let account = try createAccount(
        CreateAccountInput(kind: kind, name: "\(institution) card", currency: currency, bankCode: bankCode))
      try route(index, to: account)
    case .feeSplit(let feeMinor):
      guard let index else { throw .invalidInput("This question isn't about a transaction.") }
      let place = transactions[index].lines[0]
      let total = -place.amount.minor
      guard feeMinor > 0, feeMinor < total else { throw .invalidInput("The fee must be less than the withdrawal.") }
      transactions[index].lines = [
        place, line(SampleData.Ids.cash, "Cash", .cash, total - feeMinor),
        line(SampleData.Ids.bankFees, "Bank fees", .expense, feeMinor),
      ]
      transactions[index].counterpartLabel =
        "To Cash, \(MoneyFormatter.format(Money(minor: feeMinor, currency: currency))) fee"
      adjustBalance(SampleData.Ids.cash, by: -feeMinor, currency: currency)
    case .keep, .noFee, .acceptStatementAmount:
      break
    case .confirmSavings:
      savingsStatus = .confirmed
    case .skipSavings:
      savingsStatus = .skipped
    case .cashCount:
      guard let countedMinor else { throw .invalidInput("Say how much cash you counted.") }
      return try recordCashCount(RecordCashCountInput(countedMinor: countedMinor)).transactionId
    case .somethingElse:
      throw .invalidInput("Choose a category, person or transfer for \u{201C}Something else\u{201D}.")
    case .unknown:
      throw .invalidInput("This app version can't apply that answer.")
    }
    return nil
  }

  /// Moves the transaction's money line to `account` (a routed card text).
  mutating func route(_ index: Int, to account: AccountSummary) throws(APIError) {
    var place = transactions[index].lines[0]
    let previous = place.accountId
    place.accountId = account.id
    place.accountName = account.name
    place.accountKind = account.kind
    place.clearState = .pending
    transactions[index].lines[0] = place
    transactions[index].account = NamedRef(id: account.id, name: account.name)
    adjustBalance(previous, by: -place.amount.minor, currency: place.amount.currency)
    adjustBalance(account.id, by: place.amount.minor, currency: place.amount.currency)
    refreshPendingCounts()
  }

  mutating func void(_ index: Int, reason: String) {
    guard transactions[index].state != .void else { return }
    transactions[index].state = .void
    transactions[index].voidReason = reason
    let place = transactions[index].lines[0]
    adjustBalance(place.accountId, by: -place.amount.minor, currency: place.amount.currency)
    // What a person owed or was owed on it goes back too.
    for line in transactions[index].lines where line.accountKind == .person {
      adjustPerson(line.accountId, by: -line.amount.minor, currency: line.amount.currency)
    }
    let id = transactions[index].id
    resolve(questions.filter { $0.card.transaction?.id == id }.map(\.card.id))
    refreshPendingCounts()
  }

  /// Removes the questions and clears the open-question flag of their transactions.
  mutating func resolve(_ questionIds: [String]) {
    guard !questionIds.isEmpty else { return }
    let ids = Set(questionIds)
    questions.removeAll { ids.contains($0.card.id) }
    for index in transactions.indices {
      guard let questionId = transactions[index].questionId, ids.contains(questionId) else { continue }
      transactions[index].questionId = nil
      transactions[index].hasOpenQuestion = false
    }
  }

  // MARK: - Rules and questions

  mutating func saveRule(for transaction: TransactionDetail, classification: Classification, hits: Int) -> RuleRef {
    if let merchant = transaction.merchant {
      return saveRule(pattern: merchant, field: .merchant, classification: classification, hits: hits)
    }
    return saveRule(pattern: transaction.description, field: .description, classification: classification, hits: hits)
  }

  mutating func saveRule(
    pattern: String, field: RuleMatchField, classification: Classification, hits: Int, origin: RuleOrigin = .answer
  ) -> RuleRef {
    let id = nextId("f1")
    let summary = ruleSummary(pattern: pattern, field: field, classification: classification)
    rules.insert(
      RuleView(
        id: id, summary: summary, matchField: field, matchOp: field == .merchant ? .equals : .contains,
        pattern: pattern.uppercased(), direction: .any, action: .classify(classification), hitCount: hits,
        lastHitAt: now, active: true, createdVia: origin, createdAt: now),
      at: 0)
    return RuleRef(id: id, summary: summary)
  }

  /// The words of a rule the mock saves ("Merchant equals "SAMPLE CAFE" -> Eating out").
  func ruleSummary(pattern: String, field: RuleMatchField, classification: Classification) -> String {
    field == .merchant
      ? "Merchant equals \"\(pattern)\" -> \(describe(classification))"
      : "Description contains \"\(pattern)\" -> \(describe(classification))"
  }

  func describe(_ classification: Classification) -> String {
    switch classification {
    case .categorize(let id): SampleData.name(of: id) ?? "a category"
    case .person(let id): SampleData.name(of: id) ?? "a person"
    case .split(let split): "\(SampleData.name(of: split.categoryId) ?? "a category"), split"
    case .transfer(let id): "Transfer to \(accounts.first { $0.id == id }?.name ?? "an account")"
    case .income(let id): SampleData.name(of: id) ?? "income"
    }
  }

  /// "What was it?" for a transaction filed as Uncategorised.
  func categorizeQuestion(_ id: String, for item: TransactionListItem) -> MockQuestion {
    let magnitude = Money(minor: abs(item.amount.minor), currency: item.amount.currency)
    let card = QuestionCard(
      id: id, kind: .categorize,
      prompt: "\(MoneyFormatter.format(magnitude)) for \(item.merchant ?? item.description). What was it?",
      options: [
        QuestionOption(id: "a", label: "Groceries", action: .classify(.categorize(categoryId: SampleData.Ids.groceries)), rulable: true),
        QuestionOption(id: "b", label: "Eating out", action: .classify(.categorize(categoryId: SampleData.Ids.eatingOut)), rulable: true),
        QuestionOption(id: "other", label: "Something else", action: .somethingElse, rulable: false),
      ],
      bestOptionId: "a", amount: magnitude, transaction: item, createdAt: now)
    let key = item.merchant.map { "merchant:\($0)" }
    return MockQuestion(card: card, groupKey: key, groupLabel: item.merchant)
  }
}
