import Foundation

// The mock's writes. Each validates its input the way the server does (same error kinds, plain
// messages), changes every part of the state it touches, and records an `app.<name>` audit entry.

extension MockState {
  // MARK: - Profile and places

  mutating func updateMe(_ patch: ProfilePatch) throws(APIError) -> ProfileView {
    let sendsProfile = patch.displayName != nil || patch.pushThresholdMajor != nil || patch.digestHour != nil
      || patch.cashCheckWeekday != nil || patch.trackFrom != nil || patch.aiEnabled != nil || patch.aiConsent != nil
    if !sendsProfile, patch.onboarding?.isEmpty ?? true {
      throw .invalidInput("Send at least one setting to change.")
    }
    if let threshold = patch.pushThresholdMajor, !(0...1_000_000_000).contains(threshold) {
      throw .invalidInput("The notification threshold must be between 0 and 1,000,000,000.")
    }
    if let hour = patch.digestHour, !(0...23).contains(hour) { throw .invalidInput("digestHour must be 0 to 23.") }
    if let day = patch.cashCheckWeekday, !(0...6).contains(day) { throw .invalidInput("cashCheckWeekday must be 0 to 6.") }
    let trackFrom = try patch.trackFrom.map { day throws(APIError) in try requireTrackFrom(day) }
    // The server takes only the disclosure version it holds as current, and stamps the time itself
    // (its words: packages/server/src/ai/consent.ts). It checks this before the demo.
    if let consent = patch.aiConsent, consent.version != disclosureVersion {
      throw .invalidInput("This explanation of how Nett uses AI is out of date. Show the current one, then try again.")
    }
    // The demo is one workspace for every visitor: no switch or agreement lands there (the server's
    // words, packages/server/src/access.ts).
    if patch.aiEnabled != nil || patch.aiConsent != nil, profile.isDemo {
      throw .permissionDenied("AI settings are not available in the demo workspace")
    }
    switch patch.displayName {
    case nil: break
    case .null?: profile.displayName = nil
    case .value(let name)?:
      let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
      guard trimmed.count <= 80 else { throw .invalidInput("Keep the name under 80 characters.") }
      profile.displayName = trimmed.isEmpty ? nil : trimmed
    }
    profile.pushThresholdMajor = patch.pushThresholdMajor ?? profile.pushThresholdMajor
    profile.digestHour = patch.digestHour ?? profile.digestHour
    profile.cashCheckWeekday = patch.cashCheckWeekday ?? profile.cashCheckWeekday
    profile.trackFrom = trackFrom ?? profile.trackFrom
    profile.aiEnabled = patch.aiEnabled ?? profile.aiEnabled
    if let consent = patch.aiConsent { profile.aiConsent = AIConsent(version: consent.version, at: now.ISO8601Format()) }
    refreshAIVerdict()
    if let onboarding = patch.onboarding { applyOnboarding(onboarding) }
    record("update_profile", target: "profile", id: profile.userId)
    return profile
  }

  /// A first day Nett counts the server takes: a real day, today or earlier (`requireTrackFrom`,
  /// with its words).
  func requireTrackFrom(_ value: String) throws(APIError) -> String {
    guard let day = LocalDate(value) else {
      throw .invalidInput("pick a date (YYYY-MM-DD) for Nett to start counting")
    }
    guard day <= today else { throw .invalidInput("Nett can start counting today or earlier, not later") }
    return value
  }

  /// The setup flags merge into the stored ones, as the server's `updateProfile` does: a step sent
  /// as continued is continued; it is done when continued or when the thing it sets up exists.
  private mutating func applyOnboarding(_ patch: OnboardingPatch) {
    var state = profile.onboarding
    if let value = patch.accountsDone {
      state.continued.accountsDone = value
      state.accountsDone = value || accounts.contains { $0.systemRole == nil && !$0.archived && $0.kind != .person }
    }
    if let value = patch.shortcutDone {
      state.continued.shortcutDone = value
      state.shortcutDone = value || devices.contains { $0.revokedAt == nil }
    }
    if let value = patch.firstImportDone {
      state.continued.firstImportDone = value
      state.firstImportDone = value || !imports.isEmpty
    }
    if let value = patch.agentDone {
      state.continued.agentDone = value
      state.agentDone = value || tokens.contains { $0.revokedAt == nil } || grants.contains { $0.revokedAt == nil }
    }
    if let dismissed = patch.dismissed { state.dismissed = dismissed }
    profile.onboarding = state
  }

  mutating func createAccount(_ input: CreateAccountInput) throws(APIError) -> AccountSummary {
    let moneyKinds: Set<AccountKind> = [.bank, .creditCard, .cash, .wallet, .investment]
    let allowed = moneyKinds.union([.person, .income, .expense])
    guard allowed.contains(input.kind) else { throw .invalidInput("You can't add a \(input.kind.rawValue) place.") }
    let name = try Self.label(input.name, what: "Name", max: Self.maxPlaceName)
    if input.isSpendable == true, !Self.spendableKinds.contains(input.kind) {
      throw .invalidInput(Self.notSpendable)
    }
    if moneyKinds.contains(input.kind) {
      guard let currency = input.currency, currency.count == 3, currency.allSatisfy({ $0.isUppercase && $0.isASCII })
      else { throw .invalidInput("Choose the account's currency (for example LKR).") }
    }
    try Self.checkInstitution(input.bankCode, for: input.kind)
    if input.startingBalanceMinor != nil, ![.bank, .cash, .wallet].contains(input.kind) {
      throw .invalidInput("Only bank, cash and wallet places take a starting balance.")
    }
    let id = nextId("a1")
    switch input.kind {
    case .person:
      people.append(PersonBalance(personId: id, name: name, balances: [], lastActivity: nil))
    case .income:
      incomeSources.append(NamedPlace(id: id, name: name))
    case .expense:
      categories.append(NamedPlace(id: id, name: name))
    default:
      break
    }
    let statementBacked = input.kind == .bank || input.kind == .creditCard
    let account = AccountSummary(
      id: id, kind: input.kind, name: name, currency: input.currency, bankCode: input.bankCode,
      numberMasked: input.numberMasked, isSpendable: input.isSpendable ?? Self.spendableKinds.contains(input.kind),
      icon: input.icon, balances: input.currency.map { [Money(minor: input.startingBalanceMinor ?? 0, currency: $0)] } ?? [],
      verification: statementBacked
        ? AccountVerification(
          verifiedAsOf: nil, verifiedBalance: nil, pendingCount: 0, estimatedSince: today.description,
          balanceKnown: input.startingBalanceMinor != nil)
        : nil,
      lastCountedOn: input.kind == .cash && input.startingBalanceMinor != nil ? today.description : nil)
    accounts.append(account)
    aliases[id] = input.aliases
    record("create_account", target: "account", id: id)
    return account
  }

  mutating func updateAccount(id: String, _ input: UpdateAccountInput) throws(APIError) -> AccountSummary {
    guard let index = accounts.firstIndex(where: { $0.id == id }) else { throw .notFound("No account \(id).") }
    let kind = accounts[index].kind
    if let name = input.name { accounts[index].name = try Self.label(name, what: "Name", max: Self.maxPlaceName) }
    if let bankCode = input.bankCode {
      try Self.checkInstitution(bankCode, for: kind)
      accounts[index].bankCode = bankCode
    }
    if let spendable = input.isSpendable {
      guard !spendable || Self.spendableKinds.contains(kind) else { throw .invalidInput(Self.notSpendable) }
      accounts[index].isSpendable = spendable
    }
    if let icon = input.icon { accounts[index].icon = icon }
    if let numberMasked = input.numberMasked { accounts[index].numberMasked = numberMasked }
    record("update_account", target: "account", id: id)
    return accounts[index]
  }

  mutating func archiveAccount(id: String) throws(APIError) {
    if !accounts.contains(where: { $0.id == id }), let person = people.first(where: { $0.personId == id }) {
      // A sample person (people are places on the server): settled before archiving, then hidden.
      let open = person.balances.filter { $0.minor != 0 }
      guard open.isEmpty else {
        let amounts = open.map { MoneyFormatter.format($0) }.joined(separator: " and ")
        throw .invalidInput("\(person.name) still has a balance of \(amounts). Settle up first.")
      }
      people.removeAll { $0.personId == id }
      record("archive_account", target: "account", id: id)
      return
    }
    guard let index = accounts.firstIndex(where: { $0.id == id }) else { throw .notFound("No account \(id).") }
    if accounts[index].archived { return }
    if accounts[index].systemRole != nil {
      throw .invalidInput("\(accounts[index].name) is built in and can't be archived.")
    }
    // The server's MUST_BE_SETTLED: money places and people archive only at zero everywhere.
    let kind = accounts[index].kind
    if Self.mustBeSettled.contains(kind) {
      let balances = kind == .person
        ? people.first { $0.personId == id }?.balances ?? [] : accounts[index].balances
      let open = balances.filter { $0.minor != 0 }
      if !open.isEmpty {
        let amounts = open.map { MoneyFormatter.format($0) }.joined(separator: " and ")
        let fix = kind == .person ? "Settle up first." : "Move the money out or record the real balance first."
        throw .invalidInput("\(accounts[index].name) still has a balance of \(amounts). \(fix)")
      }
    }
    accounts[index].archived = true
    accounts[index].isSpendable = false
    record("archive_account", target: "account", id: id)
  }

  mutating func addAlias(accountId: String, _ alias: AccountAliasInput) throws(APIError) {
    guard accounts.contains(where: { $0.id == accountId }) else { throw .notFound("No account \(accountId).") }
    let value = alias.value.trimmingCharacters(in: .whitespaces)
    guard !value.isEmpty else { throw .invalidInput("Type how texts and statements name this account.") }
    if alias.kind == .cardLast4, !(value.count == 4 && value.allSatisfy(\.isNumber)) {
      throw .invalidInput("A card's last four digits are four numbers.")
    }
    aliases[accountId, default: []].append(AccountAliasInput(kind: alias.kind, value: value))
    record("add_alias", target: "account", id: accountId)
  }

  // MARK: - Transactions

  mutating func addTransaction(_ input: AddTransactionInput) throws(APIError) -> TransactionDetail {
    guard input.amount.minor > 0 else { throw .invalidInput("The amount must be more than zero.") }
    let description = try Self.label(input.description, what: "Description", max: 200)
    let date = input.date ?? today.description
    guard LocalDate(date) != nil else { throw .invalidInput("The date must be YYYY-MM-DD.") }
    let accountId: String
    if let given = input.accountId {
      accountId = given
    } else if input.direction == .out {
      accountId = SampleData.Ids.cash
    } else {
      throw .invalidInput("Say which account the money came into.")
    }
    let place = try moneyPlace(accountId)
    guard place.currency == input.amount.currency else {
      throw .invalidInput("\(place.name) is in \(place.currency ?? "?"); the amount is in \(input.amount.currency).")
    }
    let signed = input.direction == .out ? -input.amount.minor : input.amount.minor
    var counterpart: [LineView]
    var label: String
    var kind: TxnKind = input.direction == .out ? .purchase : .income
    var needsQuestion = false
    if let split = input.split {
      counterpart = try splitLines(split, total: -signed)
      label = "\(SampleData.name(of: split.categoryId) ?? "Split"), split"
      kind = .sharedBill
    } else if let personId = input.personId {
      let person = try personRef(personId)
      counterpart = [line(person.id, person.name, .person, -signed)]
      label = input.direction == .out ? "\(person.name) owes you" : "\(person.name) paid you back"
      kind = input.direction == .out ? .purchase : .settlement
    } else if input.direction == .out, let categoryId = input.categoryId {
      let category = try categoryRef(categoryId)
      counterpart = [line(category.id, category.name, .expense, -signed)]
      label = category.name
    } else if input.direction == .in, let incomeId = input.incomeAccountId {
      guard let income = incomeSources.first(where: { $0.id == incomeId }) else { throw .notFound("No income source \(incomeId).") }
      counterpart = [line(income.id, income.name, .income, -signed)]
      label = income.name
    } else {
      counterpart = [line(SampleData.Ids.uncategorised, "Uncategorised", .expense, -signed)]
      label = "Uncategorised"
      needsQuestion = true
    }
    if let projectId = input.projectId, !plan.projects.contains(where: { $0.id == projectId }) {
      throw .notFound("No project \(projectId).")
    }
    let manualPlace = place.kind == .cash || place.kind == .wallet
    let id = nextId("d1")
    let item = TransactionListItem(
      id: id, kind: kind, state: manualPlace ? .confirmed : .estimated, source: .manual, purchaseDate: date,
      description: description, merchant: input.merchant, account: NamedRef(id: place.id, name: place.name),
      amount: input.amount.currency == currency ? Money(minor: signed, currency: currency) : Money(minor: signed, currency: input.amount.currency),
      counterpartLabel: label, projectId: input.projectId, confidence: needsQuestion ? 50 : 100,
      hasOpenQuestion: needsQuestion)
    var detail = TransactionDetail(
      item, lines: [line(place.id, place.name, place.kind, signed, clear: manualPlace ? nil : .pending)] + counterpart,
      evidence: [EvidenceView(id: nextId("71"), role: .manual, note: input.note, createdAt: now)], note: input.note)
    if needsQuestion {
      let questionId = nextId("e1")
      detail.questionId = questionId
      questions.insert(categorizeQuestion(questionId, for: item), at: 0)
    }
    insert(detail)
    adjustBalance(place.id, by: signed, currency: input.amount.currency)
    for line in counterpart where line.accountKind == .person {
      adjustPerson(line.accountId, by: line.amount.minor, currency: line.amount.currency, on: date)
    }
    refreshPendingCounts()
    record("add_transaction", target: "transaction", id: id)
    return detail
  }

  mutating func editTransaction(id: String, _ input: EditTransactionInput) throws(APIError) -> TransactionDetail {
    guard let index = transactions.firstIndex(where: { $0.id == id }) else { throw .notFound("No transaction \(id).") }
    if let description = input.description {
      transactions[index].description = try Self.label(description, what: "Description", max: 200)
    }
    switch input.note {
    case nil: break
    case .null?: transactions[index].note = nil
    case .value(let note)?: transactions[index].note = note
    }
    switch input.projectId {
    case nil: break
    case .null?: transactions[index].projectId = nil
    case .value(let projectId)?:
      guard plan.projects.contains(where: { $0.id == projectId }) else { throw .notFound("No project \(projectId).") }
      transactions[index].projectId = projectId
    }
    var rule: RuleRef?
    switch input.classify {
    case nil: break
    case .classify(let classification)?:
      let before = transactions[index]
      try classify(index, as: classification)
      if input.saveAsRule == true {
        rule = saveRule(for: before, classification: classification, hits: 1)
        undoRecords[rule?.id ?? ""] = UndoRecord(questions: [], transactions: [before], taughtGroupKey: nil)
        transactions[index].rule = rule
      }
    case .tag(let projectId)?:
      guard plan.projects.contains(where: { $0.id == projectId }) else { throw .notFound("No project \(projectId).") }
      transactions[index].projectId = projectId
    case .unknown?:
      throw .invalidInput("This app version can't apply that change.")
    }
    record("edit_transaction", target: "transaction", id: id)
    return transactions[index]
  }

  mutating func voidTransaction(id: String, reason: String) throws(APIError) {
    let reason = try Self.label(reason, what: "Reason", max: 200)
    guard let index = transactions.firstIndex(where: { $0.id == id }) else { throw .notFound("No transaction \(id).") }
    guard transactions[index].state != .void else { throw .conflict("That transaction is already void.") }
    let confirmed = transactions[index].lines.contains { $0.clearState == .cleared || $0.clearState == .opening }
    guard !confirmed, transactions[index].source != .statement else {
      throw .conflict("a transaction the bank statement confirms cannot be voided")
    }
    void(index, reason: reason)
    record("void_transaction", target: "transaction", id: id)
  }

  // MARK: - Questions and rules

  mutating func answerQuestion(id: String, _ answer: QuestionAnswer) throws(APIError) -> AnswerQuestionResult {
    guard let question = questions.first(where: { $0.card.id == id }) else {
      throw .notFound("That question is no longer open.")
    }
    var transactionId = question.card.transaction?.id
    var rule: RuleRef?
    var autoResolved: [String] = []
    switch answer {
    case .option(let optionId, let saveAsRule, let counted):
      guard let option = question.card.options.first(where: { $0.id == optionId }) else {
        throw .invalidInput("This question has no option \(optionId).")
      }
      if case .classify(let classification) = option.action {
        // The server saves the rule unless told not to (`saveAsRule !== false`).
        (rule, autoResolved) = try classifyAnswer(question, classification, saveAsRule: saveAsRule != false && option.rulable)
      } else {
        let posted = try apply(option.action, to: question, countedMinor: counted)
        transactionId = transactionId ?? posted
      }
    case .custom(let custom, let saveAsRule):
      switch custom {
      case .classify(let classification):
        (rule, autoResolved) = try classifyAnswer(question, classification, saveAsRule: saveAsRule != false)
      case .assetSale:
        try apply(.assetSale, to: question, countedMinor: nil)
      case .void(let reason):
        try apply(.void(reason: reason), to: question, countedMinor: nil)
      case .unknown:
        throw .invalidInput("This app version can't apply that answer.")
      }
    }
    resolve([id])
    record("resolve_question", target: "question", id: id)
    return AnswerQuestionResult(questionId: id, transactionId: transactionId, rule: rule, autoResolvedQuestionIds: autoResolved)
  }

  mutating func answerGroup(_ input: AnswerGroupInput) throws(APIError) -> AnswerGroupResult {
    let members = questions.filter { $0.groupKey == input.groupKey }
    guard members.count >= 2, let representative = members.max(by: { $0.card.createdAt < $1.card.createdAt }) else {
      throw .notFound("That group is no longer open.")
    }
    let classification: Classification
    switch input.answer {
    case .option(let optionId, _, _):
      guard input.questionId == representative.card.id else {
        throw .invalidInput("An option answer needs questionId: the group's representativeQuestionId it was read from.")
      }
      guard let option = representative.card.options.first(where: { $0.id == optionId }) else {
        throw .invalidInput("This group has no option \(optionId).")
      }
      guard case .classify(let chosen) = option.action else {
        throw .invalidInput("Answer a group with a category, person, split, transfer or income.")
      }
      classification = chosen
    case .custom(.classify(let chosen), _):
      classification = chosen
    case .custom:
      throw .invalidInput("Answer a group with a category, person, split, transfer or income.")
    }
    let indices = members.compactMap { member in transactions.firstIndex { $0.id == member.card.transaction?.id } }
    let before = indices.map { transactions[$0] }
    for index in indices { try classify(index, as: classification) }
    let pattern = representative.groupLabel ?? input.groupKey
    let rule = saveRule(pattern: pattern, field: .merchant, classification: classification, hits: indices.count)
    for index in indices { transactions[index].rule = rule }
    undoRecords[rule.id] = UndoRecord(questions: members, transactions: before, taughtGroupKey: input.groupKey)
    taughtGroupKeys.insert(input.groupKey)
    let resolvedIds = members.map(\.card.id)
    resolve(resolvedIds)
    record("resolve_group", target: "question_group", id: input.groupKey)
    return AnswerGroupResult(
      groupKey: input.groupKey, rule: rule, resolvedQuestionIds: resolvedIds, transactionIds: before.map(\.id))
  }

  mutating func dismissQuestion(id: String) throws(APIError) {
    guard questions.contains(where: { $0.card.id == id }) else { throw .notFound("That question is no longer open.") }
    resolve([id])
    record("dismiss_question", target: "question", id: id)
  }

  mutating func undoRule(id: String) throws(APIError) -> UndoRuleResult {
    guard let index = rules.firstIndex(where: { $0.id == id }) else { throw .notFound("No rule \(id).") }
    guard rules[index].active else { throw .conflict("That rule was already undone.") }
    rules[index].active = false
    rules[index].undoneAt = now
    var reverted: [String] = []
    if let undo = undoRecords.removeValue(forKey: id) {
      for saved in undo.transactions {
        if let current = transactions.firstIndex(where: { $0.id == saved.id }) { transactions[current] = saved }
      }
      questions.append(contentsOf: undo.questions)
      if let key = undo.taughtGroupKey { taughtGroupKeys.remove(key) }
      reverted = undo.transactions.map(\.id)
    } else {
      // A rule from before this session: what it filed goes back to Questions.
      for current in transactions.indices where transactions[current].rule?.id == id {
        let questionId = nextId("e1")
        recategorize(current, as: SampleData.Ids.uncategorised)
        transactions[current].rule = nil
        transactions[current].hasOpenQuestion = true
        transactions[current].questionId = questionId
        questions.append(categorizeQuestion(questionId, for: transactions[current].listItem))
        reverted.append(transactions[current].id)
      }
    }
    record("undo_rule", target: "rule", id: id)
    return UndoRuleResult(ruleId: id, revertedTransactionIds: reverted)
  }

  // MARK: - Imports, receipts, cash, people

  mutating func importStatement(_ upload: StatementUpload) throws(APIError) -> ImportResult {
    guard let size = upload.byteCount else { throw .invalidInput("The file couldn't be read.") }
    guard size <= StatementUpload.maxFileBytes else { throw .payloadTooLarge("Statements can be up to 5 MB.") }
    guard size > 0 else { throw .invalidInput("The file is empty.") }
    if let accountId = upload.accountId, !accounts.contains(where: { $0.id == accountId }) {
      throw .notFound("No account \(accountId).")
    }
    if let previous = importedContents[upload.contentBase64] {
      let result = ImportResult(
        importId: nil, status: .duplicateFile, account: nil, createdAt: now, previousImportId: previous)
      record("import_statement", target: "statement_import", id: previous)
      return result
    }
    let id = nextId("11")
    let name = upload.fileName.lowercased()
    let readable = ["csv", "xlsx", "xls", "txt"].contains { name.hasSuffix(".\($0)") }
    let accountIndex: Int?
    if let accountId = upload.accountId {
      accountIndex = accounts.firstIndex { $0.id == accountId }
    } else {
      accountIndex = accounts.firstIndex { $0.id == (name.contains("sampath") ? SampleData.Ids.sampath : SampleData.Ids.comBank) }
    }
    let result: ImportResult
    if !readable {
      result = ImportResult(
        importId: id, status: .failed, account: nil,
        heldReason: .unsupported(message: "No bank plug-in can read \(upload.fileName). Export a CSV or XLSX statement."),
        createdAt: now)
    } else if let accountIndex, name.contains("held") {
      let account = accounts[accountIndex]
      result = ImportResult(
        importId: id, status: .held, account: NamedRef(id: account.id, name: account.name), bankCode: account.bankCode,
        periodStart: today.adding(days: -30).description, periodEnd: today.adding(days: -1).description,
        difference: Money(minor: -30_000, currency: currency), selfCheck: SelfCheckResult(ok: true, rowsChecked: 24),
        heldReason: .closingMismatch(
          .init(
            message: "The statement closes Rs 300.00 lower than Nett's records.", statementClosing: Money(minor: 9_985_000, currency: currency),
            ledgerClosing: Money(minor: 10_015_000, currency: currency), difference: Money(minor: -30_000, currency: currency),
            suspects: [])),
        createdAt: now)
    } else if let accountIndex {
      let accountId = accounts[accountIndex].id
      let yesterday = today.adding(days: -1).description
      var matched = 0
      for index in transactions.indices
      where transactions[index].state == .estimated && transactions[index].purchaseDate <= yesterday
        && transactions[index].lines.first?.accountId == accountId {
        transactions[index].state = .confirmed
        transactions[index].postedDate = transactions[index].postedDate ?? yesterday
        matched += 1
      }
      let balance = accounts[accountIndex].balances.first { $0.currency == currency } ?? Money(minor: 0, currency: currency)
      accounts[accountIndex].verification = AccountVerification(
        verifiedAsOf: yesterday, verifiedBalance: balance, pendingCount: 0, estimatedSince: today.description,
        balanceKnown: true)
      refreshPendingCounts()
      result = ImportResult(
        importId: id, status: .reconciled, account: NamedRef(id: accountId, name: accounts[accountIndex].name),
        bankCode: accounts[accountIndex].bankCode, periodStart: today.adding(days: -30).description, periodEnd: yesterday,
        closing: balance, ledgerClosing: balance, difference: Money(minor: 0, currency: currency),
        selfCheck: SelfCheckResult(ok: true, rowsChecked: matched + 3),
        summary: ImportSummary(rows: matched + 3, matchedEstimates: matched, created: 3, feeLines: 1),
        verifiedAsOf: yesterday, createdAt: now)
    } else {
      throw .notFound("No account to import into.")
    }
    imports.insert(result, at: 0)
    importedContents[upload.contentBase64] = id
    record("import_statement", target: "statement_import", id: id)
    return result
  }

  mutating func attachReceipt(_ upload: ReceiptUpload) throws(APIError) -> AttachReceiptResult {
    guard ["image/jpeg", "image/png", "image/heic"].contains(upload.mimeType) else {
      throw .invalidInput("Receipts must be JPEG, PNG or HEIC photos.")
    }
    guard let size = upload.byteCount, size > 0 else { throw .invalidInput("The photo couldn't be read.") }
    guard size <= ReceiptUpload.maxFileBytes else { throw .payloadTooLarge("Photos can be up to 5 MB.") }
    let originalId = nextId("71")
    let evidence = EvidenceView(
      id: originalId, role: .receipt, photo: .init(url: "https://example.invalid/receipts/\(originalId).jpg", mimeType: upload.mimeType),
      note: upload.extracted?.note, createdAt: now)
    if let transactionId = upload.transactionId {
      guard let index = transactions.firstIndex(where: { $0.id == transactionId }) else {
        throw .notFound("No transaction \(transactionId).")
      }
      transactions[index].evidence.append(evidence)
      record("attach_receipt", target: "transaction", id: transactionId)
      return AttachReceiptResult(originalId: originalId, transactionId: transactionId, created: false, joined: false)
    }
    guard let total = upload.extracted?.total, total.minor > 0 else {
      throw .invalidInput("Type the receipt's total so Nett can file it.")
    }
    let date = upload.extracted?.date ?? today.description
    // A card line with the same amount within a day is the same purchase: join it.
    if let match = transactions.firstIndex(where: { detail in
      detail.amount.minor == -total.minor && !detail.evidence.contains { $0.role == .receipt }
        && LocalDate(detail.purchaseDate).flatMap { day in LocalDate(date).map { abs(day.days(until: $0)) <= 1 } } == true
    }) {
      transactions[match].evidence.append(evidence)
      record("attach_receipt", target: "transaction", id: transactions[match].id)
      return AttachReceiptResult(originalId: originalId, transactionId: transactions[match].id, created: false, joined: true)
    }
    let place = upload.accountId.flatMap { id in accounts.first { $0.id == id } }
    let placeRef = (id: place?.id ?? SampleData.Ids.unassigned, name: place?.name ?? SampleData.unassignedName, kind: place?.kind ?? .clearing)
    let category = upload.extracted?.categoryId.flatMap { id in categories.first { $0.id == id }?.ref }
      ?? NamedRef(id: SampleData.Ids.uncategorised, name: "Uncategorised")
    let id = nextId("d1")
    let item = TransactionListItem(
      id: id, kind: .purchase, state: .estimated, source: .photo, purchaseDate: date,
      description: upload.extracted?.merchant ?? "Receipt", merchant: upload.extracted?.merchant,
      account: place.map { NamedRef(id: $0.id, name: $0.name) }, amount: Money(minor: -total.minor, currency: total.currency),
      counterpartLabel: category.name, confidence: 70, hasOpenQuestion: false)
    let lines = [
      line(placeRef.id, placeRef.name, placeRef.kind, -total.minor, clear: .pending),
      line(category.id, category.name, .expense, total.minor),
    ]
    insert(TransactionDetail(item, lines: lines, evidence: [evidence]))
    if let place { adjustBalance(place.id, by: -total.minor, currency: total.currency) }
    record("attach_receipt", target: "transaction", id: id)
    return AttachReceiptResult(originalId: originalId, transactionId: id, created: true, joined: false)
  }

  mutating func recordCashCount(_ input: RecordCashCountInput) throws(APIError) -> CashCountResult {
    guard input.countedMinor >= 0 else { throw .invalidInput("Counted cash can't be negative.") }
    let accountId = input.accountId ?? SampleData.Ids.cash
    guard let index = accounts.firstIndex(where: { $0.id == accountId }) else { throw .notFound("No account \(accountId).") }
    guard accounts[index].kind == .cash else { throw .invalidInput("Count cash on a cash place.") }
    let cashCurrency = accounts[index].currency ?? currency
    let expected = accounts[index].balances.first { $0.currency == cashCurrency }?.minor ?? 0
    let gap = expected - input.countedMinor
    var transactionId: String?
    if gap != 0 {
      let id = nextId("d1")
      transactionId = id
      let found = gap < 0
      let counterpart = found
        ? line(SampleData.Ids.otherIncome, "Other income", .income, gap)
        : line(SampleData.Ids.cashUntracked, "Cash, untracked", .expense, gap)
      let item = TransactionListItem(
        id: id, kind: .cashGap, state: .confirmed, source: .manual, purchaseDate: today.description,
        description: found ? "Cash, found" : "Cash, untracked", account: NamedRef(id: accountId, name: accounts[index].name),
        amount: Money(minor: -gap, currency: cashCurrency), counterpartLabel: found ? "Other income" : "Cash, untracked",
        confidence: 100, hasOpenQuestion: false)
      let cashLine = line(accountId, accounts[index].name, .cash, -gap)
      let evidence = EvidenceView(id: nextId("71"), role: .manual, note: "From a cash count", createdAt: now)
      insert(TransactionDetail(item, lines: [cashLine, counterpart], evidence: [evidence]))
    }
    accounts[index].balances = [Money(minor: input.countedMinor, currency: cashCurrency)]
    accounts[index].lastCountedOn = today.description
    resolve(questions.filter { $0.card.kind == .cashCount }.map(\.card.id))
    let countId = nextId("e2")
    record("record_cash_count", target: "cash_count", id: countId)
    return CashCountResult(
      countId: countId, expected: Money(minor: expected, currency: cashCurrency),
      counted: Money(minor: input.countedMinor, currency: cashCurrency), gap: Money(minor: gap, currency: cashCurrency),
      transactionId: transactionId)
  }

  mutating func settlePerson(_ input: SettlePersonInput) throws(APIError) -> TransactionDetail {
    guard input.amount.minor > 0 else { throw .invalidInput("The amount must be more than zero.") }
    let person = try personRef(input.personId)
    let place = try moneyPlace(input.accountId)
    let date = input.date ?? today.description
    guard LocalDate(date) != nil else { throw .invalidInput("The date must be YYYY-MM-DD.") }
    let theyPaid = input.direction == .theyPaidMe
    let signed = theyPaid ? input.amount.minor : -input.amount.minor
    let id = nextId("d1")
    let item = TransactionListItem(
      id: id, kind: .settlement, state: place.kind == .cash || place.kind == .wallet ? .confirmed : .estimated,
      source: .manual, purchaseDate: date, description: theyPaid ? "\(person.name) paid you back" : "You paid \(person.name)",
      account: NamedRef(id: place.id, name: place.name), amount: Money(minor: signed, currency: input.amount.currency),
      counterpartLabel: theyPaid ? "\(person.name) paid you back" : "Paid \(person.name)", confidence: 100,
      hasOpenQuestion: false)
    let detail = TransactionDetail(
      item, lines: [line(place.id, place.name, place.kind, signed), line(person.id, person.name, .person, -signed)],
      evidence: [EvidenceView(id: nextId("71"), role: .manual, note: input.note, createdAt: now)], note: input.note)
    insert(detail)
    adjustBalance(place.id, by: signed, currency: input.amount.currency)
    adjustPerson(person.id, by: -signed, currency: input.amount.currency, on: date)
    refreshPendingCounts()
    record("settle_person", target: "transaction", id: id)
    return detail
  }

  // MARK: - Access

  mutating func createDevice(name: String) throws(APIError) -> CreatedDevice {
    guard !profile.isDemo else { throw .permissionDenied("The demo can't connect a phone.") }
    let name = try Self.label(name, what: "Name", max: 60)
    let id = nextId("21")
    let prefix = "nett_dv_\(String(serial, radix: 16))"
    let device = DeviceView(id: id, name: name, tokenPrefix: prefix, createdAt: now, smsCount: 0)
    devices.insert(device, at: 0)
    record("create_device", target: "device", id: id)
    return CreatedDevice(item: device, token: "\(prefix)_MOCKSECRET\(serial)")
  }

  mutating func revokeDevice(id: String) throws(APIError) {
    guard let index = devices.firstIndex(where: { $0.id == id }) else { throw .notFound("No device \(id).") }
    if devices[index].revokedAt == nil { devices[index].revokedAt = now }
    record("revoke_device", target: "device", id: id)
  }

  /// The mock keeps the sender as typed, trimmed and uppercased; the server's full normalisation is
  /// core's `normalizeSender`.
  mutating func bindSmsSender(_ input: SmsSenderInput) throws(APIError) -> SmsSender {
    let sender = input.sender.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
    guard !sender.isEmpty else { throw .invalidInput("Type the sender, as your bank's texts show it.") }
    guard accounts.contains(where: { $0.id == input.accountId }) else { throw .notFound("No account \(input.accountId).") }
    let bound = SmsSender(sender: sender, accountId: input.accountId)
    smsSenders.removeAll { $0.sender == sender }
    smsSenders.append(bound)
    record("bind_sms_sender", target: "sms_sender", id: sender)
    return bound
  }

  mutating func unbindSmsSender(_ sender: String) throws(APIError) {
    guard smsSenders.contains(where: { $0.sender == sender }) else { throw .notFound("No sender \(sender).") }
    smsSenders.removeAll { $0.sender == sender }
    record("unbind_sms_sender", target: "sms_sender", id: sender)
  }

  mutating func registerPushToken(_ input: PushTokenInput) throws(APIError) {
    guard !profile.isDemo else { throw .permissionDenied("The demo can't turn on notifications.") }
    guard (64...200).contains(input.token.count), input.token.allSatisfy(\.isHexDigit) else {
      throw .invalidInput("That isn't an APNs device token.")
    }
    pushTokens.insert(input.token)
    record("register_push", target: "push_token", id: nil)
  }

  mutating func unregisterPushToken(_ token: String) {
    pushTokens.remove(token)
    record("unregister_push", target: "push_token", id: nil)
  }

  mutating func createAgentToken(_ input: CreateAgentTokenInput) throws(APIError) -> CreatedSecret<AgentTokenView> {
    let name = try Self.label(input.name, what: "Token name", max: 60)
    guard input.scope.isKnown else { throw .invalidInput("Choose read or read and write.") }
    if let days = input.expiresInDays, !(1...365).contains(days) {
      throw .invalidInput("Tokens expire after 1 to 365 days, or never.")
    }
    let id = nextId("91")
    let prefix = "nett_at_\(String(serial, radix: 16))"
    let token = AgentTokenView(
      id: id, name: name, scope: input.scope, tokenPrefix: prefix, createdAt: now,
      expiresAt: input.expiresInDays.map { now.addingTimeInterval(TimeInterval($0) * 86_400) })
    tokens.insert(token, at: 0)
    record("create_agent_token", target: "agent_token", id: id)
    return CreatedSecret(item: token, token: "\(prefix)_MOCKSECRET\(serial)")
  }

  mutating func revokeAgentToken(id: String) throws(APIError) {
    guard let index = tokens.firstIndex(where: { $0.id == id }) else { throw .notFound("No agent token \(id).") }
    if tokens[index].revokedAt == nil { tokens[index].revokedAt = now }
    record("revoke_agent_token", target: "agent_token", id: id)
  }

  mutating func revokeOAuthGrant(id: String) throws(APIError) {
    guard let index = grants.firstIndex(where: { $0.id == id }) else { throw .notFound("No connected app \(id).") }
    if grants[index].revokedAt == nil { grants[index].revokedAt = now }
    record("revoke_grant", target: "oauth_grant", id: id)
  }
}
