import Foundation
import Testing
@testable import NettKit

@Suite("MockNettAPI behaviour")
struct MockNettAPITests {
  private let lkr = { (minor: Int64) in Money(minor: minor, currency: "LKR") }

  // MARK: Questions and rules

  @Test("answering a group files every member, saves a rule, and Undo brings it all back")
  func groupAnswerAndUndo() async throws {
    let api = MockNettAPI()
    let group = try #require(try await api.reviewQueue(limit: nil).groups.first)
    let best = try #require(group.bestOption)
    let result = try await api.answerGroup(
      AnswerGroupInput(groupKey: group.key, answer: .option(id: best.id), questionId: group.representativeQuestionId))
    #expect(result.resolvedQuestionIds.count == 5 && result.transactionIds.count == 5)
    #expect(result.rule.summary == #"Merchant equals "SAMPLE CAFE" -> Eating out"#)

    let after = try await api.reviewQueue(limit: nil)
    #expect(!after.groups.contains { $0.key == group.key })
    #expect(after.progress == ReviewProgress(taught: 2, total: 3))
    for id in result.transactionIds {
      let detail = try await api.transaction(id: id)
      #expect(detail.counterpartLabel == "Eating out" && !detail.hasOpenQuestion && detail.rule?.id == result.rule.id)
    }
    let rule = try #require(try await api.rules().first { $0.id == result.rule.id })
    #expect(rule.hitCount == 5 && rule.active && rule.createdVia == .answer)

    let undo = try await api.undoRule(id: result.rule.id)
    #expect(Set(undo.revertedTransactionIds) == Set(result.transactionIds))
    let restored = try await api.reviewQueue(limit: nil)
    #expect(restored.groups.first { $0.key == group.key }?.count == 5)
    #expect(restored.progress == ReviewProgress(taught: 1, total: 3))
    let reverted = try await api.transaction(id: result.transactionIds[0])
    #expect(reverted.counterpartLabel == "Uncategorised" && reverted.hasOpenQuestion && reverted.rule == nil)
    #expect(try await api.rules().first { $0.id == result.rule.id }?.active == false)
    await MockCheck.fails("conflict") { try await api.undoRule(id: result.rule.id) }
    #expect(MockCheck.balanced(try await MockCheck.allTransactions(api)))
  }

  @Test("group answers are refused without the representative question, with a non-classifying option, or when gone")
  func groupAnswerRefusals() async throws {
    let api = MockNettAPI()
    let group = try #require(try await api.reviewQueue(limit: nil).groups.first)
    await MockCheck.fails("invalidInput") {
      try await api.answerGroup(AnswerGroupInput(groupKey: group.key, answer: .option(id: "a")))
    }
    await MockCheck.fails("invalidInput") {
      try await api.answerGroup(AnswerGroupInput(groupKey: group.key, answer: .option(id: "other"), questionId: group.representativeQuestionId))
    }
    await MockCheck.fails("invalidInput") {
      try await api.answerGroup(AnswerGroupInput(groupKey: group.key, answer: .custom(.assetSale)))
    }
    await MockCheck.fails("notFound") {
      try await api.answerGroup(AnswerGroupInput(groupKey: "merchant:NOWHERE", answer: .custom(.classify(.categorize(categoryId: SampleData.Ids.groceries)))))
    }
    #expect(try await api.reviewQueue(limit: nil).groups.first?.count == 5)
  }

  @Test("a single answer saved as a rule files the rest of its merchant too; Undo restores both")
  func singleAnswerAsRule() async throws {
    let api = MockNettAPI()
    let group = try #require(try await api.reviewQueue(limit: nil).groups.first { $0.label == "SAMPLE FOOD APP" })
    let result = try await api.answerQuestion(id: group.representativeQuestionId, .option(id: "b", saveAsRule: true))
    #expect(result.rule != nil && result.autoResolvedQuestionIds.count == 2)
    #expect(try await api.reviewQueue(limit: nil).groups.count == 1)
    let undo = try await api.undoRule(id: try #require(result.rule?.id))
    #expect(undo.revertedTransactionIds.count == 3)
    #expect(try await api.reviewQueue(limit: nil).groups.first { $0.label == "SAMPLE FOOD APP" }?.count == 3)
  }

  @Test("options without a rule: fee split, never posted, savings, cash count, something else")
  func otherAnswers() async throws {
    let api = MockNettAPI()
    let singles = try await api.reviewQueue(limit: nil).singles
    let fee = try #require(singles.first { $0.kind == .feePattern })
    _ = try await api.answerQuestion(id: fee.id, .option(id: "a"))
    let atm = try await api.transaction(id: try #require(fee.transaction?.id))
    #expect(atm.lines.count == 3 && atm.counterpartLabel.contains("Rs 30.00 fee"))

    let hotel = try #require(singles.first { $0.kind == .neverPosted })
    _ = try await api.answerQuestion(id: hotel.id, .option(id: "a"))
    #expect(try await api.transaction(id: try #require(hotel.transaction?.id)).state == .void)

    let savings = try #require(singles.first { $0.kind == .savingsTransfer })
    _ = try await api.answerQuestion(id: savings.id, .option(id: "b"))
    #expect(try await api.home(queueLimit: nil).safeToSpend.cycle?.savings?.status == .skipped)

    let cash = try #require(singles.first { $0.kind == .cashCount })
    await MockCheck.fails("invalidInput") { try await api.answerQuestion(id: cash.id, .option(id: "a")) }
    _ = try await api.answerQuestion(id: cash.id, .option(id: "a", cashCountedMinor: 400_000))
    #expect(try await api.accounts().accounts.first { $0.kind == .cash }?.balances == [lkr(400_000)])

    let transfer = try #require(singles.first { $0.kind == .transferOrSpend })
    await MockCheck.fails("invalidInput") { try await api.answerQuestion(id: transfer.id, .option(id: "other")) }
    await MockCheck.fails("invalidInput") { try await api.answerQuestion(id: transfer.id, .option(id: "zz")) }
    _ = try await api.answerQuestion(id: transfer.id, .custom(.classify(.transfer(toAccountId: SampleData.Ids.sampath))))
    let moved = try await api.transaction(id: try #require(transfer.transaction?.id))
    #expect(moved.kind == .transfer && moved.counterpartLabel == "To Sampath savings")
    await MockCheck.fails("notFound") { try await api.answerQuestion(id: transfer.id, .option(id: "a")) }
    #expect(MockCheck.balanced(try await MockCheck.allTransactions(api)))
  }

  @Test("routing an unknown card moves the money out of Unassigned payment")
  func routeAccount() async throws {
    let api = MockNettAPI()
    let route = try #require(try await api.reviewQueue(limit: nil).singles.first { $0.kind == .routeAccount })
    let before = try await api.accounts().accounts.first { $0.id == SampleData.Ids.comBankCredit }?.balances.first
    _ = try await api.answerQuestion(id: route.id, .option(id: "a"))
    let detail = try await api.transaction(id: try #require(route.transaction?.id))
    #expect(detail.account?.id == SampleData.Ids.comBankCredit)
    let after = try await api.accounts().accounts.first { $0.id == SampleData.Ids.comBankCredit }?.balances.first
    #expect(after?.minor == (before?.minor ?? 0) - 275_000)
  }

  @Test("undoing a rule from before sends what it filed back to Questions")
  func undoSeededRule() async throws {
    let api = MockNettAPI()
    let undo = try await api.undoRule(id: SampleData.Ids.supermarketRule)
    #expect(undo.revertedTransactionIds.count == 4)
    let group = try await api.reviewQueue(limit: nil).groups.first { $0.label == "SAMPLE SUPERMARKET" }
    #expect(group?.count == 4)
    await MockCheck.fails("notFound") { try await api.undoRule(id: SampleData.uuid("f1", 999)) }
  }

  @Test("dismissing a question removes it")
  func dismiss() async throws {
    let api = MockNettAPI()
    let single = try #require(try await api.reviewQueue(limit: nil).singles.first)
    try await api.dismissQuestion(id: single.id)
    #expect(!(try await api.reviewQueue(limit: nil).singles.contains { $0.id == single.id }))
    await MockCheck.fails("notFound") { try await api.dismissQuestion(id: single.id) }
  }

  // MARK: Money moves

  @Test("a cash spend lowers the cash balance and today's safe-to-spend")
  func addSpend() async throws {
    let api = MockNettAPI()
    let before = try await api.home(queueLimit: nil)
    let detail = try await api.addTransaction(
      AddTransactionInput(amount: lkr(85_000), direction: .out, description: "Lunch", categoryId: SampleData.Ids.eatingOut))
    #expect(detail.amount == lkr(-85_000) && detail.state == .confirmed && detail.source == .manual)
    #expect(detail.account?.id == SampleData.Ids.cash && detail.counterpartLabel == "Eating out")
    let after = try await api.home(queueLimit: nil)
    #expect(after.safeToSpend.today.minor == before.safeToSpend.today.minor - 85_000)
    #expect(after.safeToSpend.cycle?.spentToday.minor == 205_000)
    let cash = after.accounts.first { $0.kind == .cash }?.balances.first
    #expect(cash == lkr(450_000 - 85_000))
    #expect(try await api.transactions(TransactionFilter(limit: 1)).items.first?.id == detail.id)
  }

  @Test("an uncategorised spend raises a question; money in needs an account")
  func addTransactionRules() async throws {
    let api = MockNettAPI()
    let open = try await api.reviewQueue(limit: nil).singles.count
    let detail = try await api.addTransaction(
      AddTransactionInput(amount: lkr(50_000), direction: .out, description: "Something", accountId: SampleData.Ids.genie))
    #expect(detail.hasOpenQuestion && detail.questionId != nil)
    #expect(try await api.reviewQueue(limit: nil).singles.count == open + 1)
    await MockCheck.fails("invalidInput") {
      try await api.addTransaction(AddTransactionInput(amount: lkr(1_000), direction: .in, description: "Refund"))
    }
    await MockCheck.fails("invalidInput") {
      try await api.addTransaction(AddTransactionInput(amount: lkr(0), direction: .out, description: "Nothing"))
    }
    await MockCheck.fails("invalidInput") {
      try await api.addTransaction(AddTransactionInput(amount: lkr(1_000), direction: .out, description: "   "))
    }
    await MockCheck.fails("invalidInput") {
      try await api.addTransaction(AddTransactionInput(amount: Money(minor: 100, currency: "USD"), direction: .out, description: "Coffee"))
    }
    await MockCheck.fails("notFound") {
      try await api.addTransaction(AddTransactionInput(amount: lkr(1_000), direction: .out, description: "x", categoryId: "nope"))
    }
    let split = try await api.addTransaction(
      AddTransactionInput(
        amount: lkr(100_001), direction: .out, description: "Dinner", accountId: SampleData.Ids.cash,
        split: Split(categoryId: SampleData.Ids.eatingOut, shares: [PersonShare(personId: SampleData.Ids.ama, weight: 1)], myWeight: 1)))
    #expect(split.kind == .sharedBill && split.lines.map(\.amount.minor).sorted() == [-100_001, 50_000, 50_001])
  }

  @Test("a cash count posts the gap and dates the count; nonsense counts are refused")
  func cashCount() async throws {
    let api = MockNettAPI()
    let result = try await api.recordCashCount(RecordCashCountInput(countedMinor: 380_000))
    #expect(result.expected == lkr(450_000) && result.counted == lkr(380_000) && result.gap == lkr(70_000))
    let gap = try await api.transaction(id: try #require(result.transactionId))
    #expect(gap.kind == .cashGap && gap.amount == lkr(-70_000))
    let cash = try #require(try await api.accounts().accounts.first { $0.kind == .cash })
    #expect(cash.lastCountedOn == "2026-12-03" && cash.balances == [lkr(380_000)])
    #expect(!(try await api.reviewQueue(limit: nil).singles.contains { $0.kind == .cashCount }))
    let exact = try await api.recordCashCount(RecordCashCountInput(countedMinor: 380_000))
    #expect(exact.gap.isZero && exact.transactionId == nil)
    await MockCheck.fails("invalidInput") { try await api.recordCashCount(RecordCashCountInput(countedMinor: -1)) }
    await MockCheck.fails("invalidInput") {
      try await api.recordCashCount(RecordCashCountInput(countedMinor: 1, accountId: SampleData.Ids.comBank))
    }
  }

  @Test("settling with a person moves their balance and the account's")
  func settle() async throws {
    let api = MockNettAPI()
    let detail = try await api.settlePerson(
      SettlePersonInput(personId: SampleData.Ids.ama, amount: lkr(200_000), direction: .theyPaidMe, accountId: SampleData.Ids.cash))
    #expect(detail.kind == .settlement && detail.amount == lkr(200_000) && detail.counterpartLabel == "Ama paid you back")
    let ama = try #require(try await api.people().first { $0.personId == SampleData.Ids.ama })
    #expect(ama.balances.isEmpty && ama.lastActivity == "2026-12-03")
    await MockCheck.fails("notFound") {
      try await api.settlePerson(SettlePersonInput(personId: "nobody", amount: lkr(1), direction: .iPaidThem, accountId: SampleData.Ids.cash))
    }
    await MockCheck.fails("invalidInput") {
      try await api.settlePerson(
        SettlePersonInput(personId: SampleData.Ids.kamal, amount: lkr(1), direction: .iPaidThem, accountId: SampleData.Ids.moneyMarket))
    }
  }

  @Test("editing: note and project tri-state, a new category saved as a rule, void once")
  func editAndVoid() async throws {
    let api = MockNettAPI()
    let item = try #require(try await api.transactions(TransactionFilter(search: "king coconut")).items.first)
    let edited = try await api.editTransaction(
      id: item.id,
      EditTransactionInput(classify: .classify(.categorize(categoryId: SampleData.Ids.groceries)), projectId: .value(SampleData.Ids.homeOffice), note: .value("For the stall"), saveAsRule: true))
    #expect(edited.counterpartLabel == "Groceries" && edited.projectId == SampleData.Ids.homeOffice && edited.note == "For the stall")
    #expect(edited.rule?.summary == #"Description contains "King coconut" -> Groceries"#)
    let cleared = try await api.editTransaction(id: item.id, EditTransactionInput(projectId: .null, note: .null))
    #expect(cleared.projectId == nil && cleared.note == nil && cleared.counterpartLabel == "Groceries")
    await MockCheck.fails("notFound") { try await api.editTransaction(id: item.id, EditTransactionInput(projectId: .value("nope"))) }

    let cashBefore = try await api.accounts().accounts.first { $0.kind == .cash }?.balances.first?.minor ?? 0
    try await api.voidTransaction(id: item.id, reason: "Typed twice")
    #expect(try await api.transaction(id: item.id).voidReason == "Typed twice")
    #expect(try await api.accounts().accounts.first { $0.kind == .cash }?.balances.first?.minor == cashBefore + 20_000)
    await MockCheck.fails("conflict") { try await api.voidTransaction(id: item.id, reason: "Again") }
    await MockCheck.fails("invalidInput") { try await api.voidTransaction(id: item.id, reason: " ") }
  }

  @Test("receipts join a matching card line, otherwise create a purchase; only photos")
  func receipts() async throws {
    let api = MockNettAPI()
    let bytes = Data([0xFF, 0xD8, 0xFF, 0xE0])
    let joined = try await api.attachReceipt(
      ReceiptUpload(data: bytes, mimeType: "image/jpeg", extracted: .init(date: "2026-12-02", total: lkr(800_000))))
    #expect(joined.joined && !joined.created)
    let created = try await api.attachReceipt(
      ReceiptUpload(data: bytes, mimeType: "image/png", extracted: .init(merchant: "SAMPLE KIOSK", total: lkr(12_345))))
    #expect(created.created && !created.joined)
    #expect(try await api.transaction(id: created.transactionId).evidence.first?.role == .receipt)
    await MockCheck.fails("invalidInput") { try await api.attachReceipt(ReceiptUpload(data: bytes, mimeType: "application/pdf")) }
    await MockCheck.fails("invalidInput") { try await api.attachReceipt(ReceiptUpload(data: bytes, mimeType: "image/jpeg")) }
  }

  // MARK: Imports

  @Test("statement imports: reconciled, duplicate, held, unsupported, too big")
  func imports() async throws {
    let api = MockNettAPI()
    let pendingBefore = try await api.imports(limit: nil).accounts.first { $0.id == SampleData.Ids.comBank }?.pendingCount ?? 0
    #expect(pendingBefore > 0)
    let csv = Data("Account Number,Currency\n".utf8)
    let reconciled = try await api.importStatement(StatementUpload(fileName: "combank-dec.csv", data: csv))
    #expect(reconciled.status == .reconciled && reconciled.verifiedAsOf == "2026-12-02")
    #expect((reconciled.summary?.matchedEstimates ?? 0) > 0)
    #expect(try await api.imports(limit: nil).accounts.first { $0.id == SampleData.Ids.comBank }?.pendingCount ?? 0 < pendingBefore)
    #expect(try await api.importResult(id: try #require(reconciled.importId)) == reconciled)

    let duplicate = try await api.importStatement(StatementUpload(fileName: "again.csv", data: csv))
    #expect(duplicate.status == .duplicateFile && duplicate.previousImportId == reconciled.importId && duplicate.importId == nil)
    let held = try await api.importStatement(StatementUpload(fileName: "sampath-held.xlsx", data: Data("other".utf8)))
    #expect(held.status == .held && held.heldReason?.message != nil && held.account?.id == SampleData.Ids.sampath)
    let failed = try await api.importStatement(StatementUpload(fileName: "statement.pdf", data: Data("pdf".utf8)))
    #expect(failed.status == .failed)
    guard case .unsupported = failed.heldReason else { Issue.record("not unsupported"); return }
    await MockCheck.fails("payloadTooLarge") {
      try await api.importStatement(StatementUpload(fileName: "big.csv", data: Data(count: StatementUpload.maxFileBytes + 1)))
    }
    await MockCheck.fails("invalidInput") {
      try await api.importStatement(StatementUpload(fileName: "x.csv", contentBase64: "%%%"))
    }
    await MockCheck.fails("notFound") { try await api.importResult(id: "nope") }
    #expect(try await api.imports(limit: 2).imports.count == 2)
    await MockCheck.fails("invalidInput") { try await api.imports(limit: 0) }
  }

  // MARK: Lists

  @Test("transactions page by cursor without gaps or repeats, and filter")
  func paging() async throws {
    let api = MockNettAPI()
    var seen: [String] = []
    var cursor: String?
    repeat {
      let page = try await api.transactions(TransactionFilter(limit: 10, cursor: cursor))
      #expect(page.items.count <= 10)
      seen += page.items.map(\.id)
      cursor = page.nextCursor
    } while cursor != nil
    #expect(seen.count == Set(seen).count && seen.count >= 55)
    let estimated = try await api.transactions(TransactionFilter(state: [.estimated], limit: 200)).items
    #expect(!estimated.isEmpty && estimated.allSatisfy { $0.state == .estimated })
    let comBank = try await api.transactions(TransactionFilter(accountId: SampleData.Ids.comBank, limit: 200)).items
    #expect(comBank.allSatisfy { $0.account?.id == SampleData.Ids.comBank })
    let cafe = try await api.transactions(TransactionFilter(search: "sample cafe", limit: 200)).items
    #expect(cafe.count == 11)
    let november = try await api.transactions(TransactionFilter(from: "2026-11-20", to: "2026-11-21", limit: 200)).items
    #expect(november.allSatisfy { ("2026-11-20"..."2026-11-21").contains($0.purchaseDate) })
    let big = try await api.transactions(TransactionFilter(minAbsMinor: 5_000_000, limit: 200)).items
    #expect(big.allSatisfy { abs($0.amount.minor) >= 5_000_000 } && big.count == 3)
    await MockCheck.fails("invalidInput") { try await api.transactions(TransactionFilter(limit: 201)) }
    await MockCheck.fails("invalidInput") { try await api.transactions(TransactionFilter(cursor: "garbage")) }
    let detail = try await api.account(id: SampleData.Ids.comBank)
    #expect(detail.recent.items.count == 20 && detail.recent.nextCursor != nil)
    await MockCheck.fails("notFound") { try await api.account(id: "nope") }
  }

  @Test("spending groups by category, merchant and day, with caps")
  func spending() async throws {
    let api = MockNettAPI()
    let byCategory = try await api.spending(SpendingQuery())
    #expect(byCategory.groups.map(\.total.minor) == byCategory.groups.map(\.total.minor).sorted(by: >))
    #expect(byCategory.total.minor == byCategory.groups.reduce(0) { $0 + $1.total.minor })
    let groceries = try #require(byCategory.groups.first { $0.key == SampleData.Ids.groceries })
    #expect(groceries.cap == Money(minor: 4_000_000, currency: "LKR") && groceries.capUsedBps != nil)
    let withProjects = try await api.spending(SpendingQuery(includeProjects: true))
    #expect(withProjects.total.minor > byCategory.total.minor)
    let byMerchant = try await api.spending(SpendingQuery(groupBy: .merchant))
    #expect(byMerchant.groups.contains { $0.key == "SAMPLE CAFE" })
    let byDay = try await api.spending(SpendingQuery(from: "2026-12-03", to: "2026-12-03", groupBy: .day))
    #expect(byDay.groups.map(\.key) == ["2026-12-03"])
    await MockCheck.fails("invalidInput") { try await api.spending(SpendingQuery(from: "2026-12-04", to: "2026-12-01")) }
  }

  // MARK: Plan

  @Test("plan sections: reserved moves safe-to-spend, caps come and go, goals and decisions")
  func setPlan() async throws {
    let api = MockNettAPI()
    let before = try await api.home(queueLimit: nil).safeToSpend
    _ = try await api.setPlan(.reserved(amountMinor: 2_500_000 + 2_200_000))
    let after = try await api.home(queueLimit: nil).safeToSpend
    #expect(after.cycle?.remaining.minor == (before.cycle?.remaining.minor ?? 0) - 2_200_000)
    var plan = try await api.setPlan(.cap(categoryId: SampleData.Ids.shopping, capMinor: 500_000))
    #expect(plan.caps.contains { $0.categoryId == SampleData.Ids.shopping && $0.spent.minor == 330_000 })
    plan = try await api.setPlan(.cap(categoryId: SampleData.Ids.shopping, capMinor: nil))
    #expect(!plan.caps.contains { $0.categoryId == SampleData.Ids.shopping })
    _ = try await api.setPlan(.goal(GoalInput(name: "Gold coins", targetMode: .perUnit, unitPriceMinor: 18_500_000, quantityMilli: 1_500, depositBps: .value(5_000))))
    let goal = try #require(try await api.plan().goals.first { $0.name == "Gold coins" })
    #expect(goal.fullPrice.minor == 27_750_000 && goal.target.minor == 13_875_000 && goal.projectedDate != nil)
    _ = try await api.setPlan(.savingsDecision(.init(cycleId: SampleData.Ids.cycle, decision: .confirm)))
    #expect(try await api.plan().safeToSpend.cycle?.savings?.status == .confirmed)
    _ = try await api.setPlan(.income(.init(isSalary: true, payerPattern: .null, expectedMinor: .value(26_000_000))))
    #expect(try await api.plan().plan.incomeProfiles.first?.payerPattern == nil)
    _ = try await api.setPlan(.project(.init(name: "Garden", budgetMinor: .value(1_000_000))))
    #expect(try await api.plan().plan.projects.count == 2)
    await MockCheck.fails("invalidInput") { try await api.setPlan(.unknown(["section": .string("auto_sweep")])) }
    await MockCheck.fails("invalidInput") { try await api.setPlan(.cap(categoryId: SampleData.Ids.health, capMinor: 0)) }
    await MockCheck.fails("notFound") { try await api.setPlan(.holdingPrice(.init(holdingId: "nope", priceMicro: 1, asOf: "2026-12-01"))) }
    await MockCheck.fails("notFound") { try await api.setPlan(.savingsDecision(.init(cycleId: "nope", decision: .skip))) }
  }

  // MARK: Places, profile, access

  @Test("accounts: create with an institution, update, archive, aliases")
  func accounts() async throws {
    let api = MockNettAPI()
    let created = try await api.createAccount(
      CreateAccountInput(kind: .bank, name: "HNB savings", currency: "LKR", bankCode: "hnb", startingBalanceMinor: 1_000_000))
    #expect(created.balances == [lkr(1_000_000)] && created.verification?.balanceKnown == true && created.isSpendable)
    await MockCheck.fails("invalidInput") { try await api.createAccount(CreateAccountInput(kind: .wallet, name: "W", currency: "LKR", bankCode: "hnb")) }
    await MockCheck.fails("invalidInput") { try await api.createAccount(CreateAccountInput(kind: .equity, name: "E")) }
    await MockCheck.fails("invalidInput") { try await api.createAccount(CreateAccountInput(kind: .bank, name: "No currency")) }
    let renamed = try await api.updateAccount(id: created.id, UpdateAccountInput(name: "HNB salary", isSpendable: false))
    #expect(renamed.name == "HNB salary" && !renamed.isSpendable)
    try await api.addAlias(accountId: created.id, AccountAliasInput(kind: .cardLast4, value: "4321"))
    await MockCheck.fails("invalidInput") { try await api.addAlias(accountId: created.id, AccountAliasInput(kind: .cardLast4, value: "12")) }
    await MockCheck.fails("invalidInput") { try await api.archiveAccount(id: created.id) }  // still holds Rs 10,000
    let empty = try await api.createAccount(CreateAccountInput(kind: .bank, name: "HNB old", currency: "LKR", bankCode: "hnb"))
    try await api.archiveAccount(id: empty.id)
    #expect(try await api.accounts().accounts.first { $0.id == empty.id }?.archived == true)
    #expect(!(try await api.home(queueLimit: nil).accounts.contains { $0.id == empty.id }))
    await MockCheck.fails("invalidInput") { try await api.archiveAccount(id: SampleData.Ids.cash) }
    let person = try await api.createAccount(CreateAccountInput(kind: .person, name: "Sunil"))
    #expect(try await api.people().contains { $0.personId == person.id })
  }

  @Test("as strict as the server: spendable kinds, settled archives, statement-backed voids, names, savings")
  func serverRules() async throws {
    let api = MockNettAPI()
    // Credit cards never count toward Safe to spend; a new one is not spendable.
    await MockCheck.fails("invalidInput") {
      try await api.createAccount(CreateAccountInput(kind: .creditCard, name: "Card", currency: "LKR", isSpendable: true))
    }
    let card = try await api.createAccount(CreateAccountInput(kind: .creditCard, name: "Sample card", currency: "LKR"))
    #expect(!card.isSpendable)
    await MockCheck.fails("invalidInput") { try await api.updateAccount(id: card.id, UpdateAccountInput(isSpendable: true)) }
    #expect(try await api.accounts().accounts.first { $0.id == SampleData.Ids.comBankCredit }?.isSpendable == false)
    // Names up to 80 characters, as the server.
    let long = String(repeating: "n", count: 80)
    #expect(try await api.updateAccount(id: card.id, UpdateAccountInput(name: long)).name == long)
    await MockCheck.fails("invalidInput") { try await api.updateAccount(id: card.id, UpdateAccountInput(name: long + "n")) }
    // A person who still owes, or is owed, is settled before archiving.
    await MockCheck.fails("invalidInput") { try await api.archiveAccount(id: SampleData.Ids.ama) }
    // A transaction the statement confirms cannot be voided.
    let confirmed = try #require(
      try await MockCheck.allTransactions(api).first { $0.lines.contains { $0.clearState == .cleared } && $0.state != .void })
    await MockCheck.fails("conflict") { try await api.voidTransaction(id: confirmed.id, reason: "Not mine") }
    // A fixed savings amount of zero is refused (stop saving with mode none).
    await MockCheck.fails("invalidInput") {
      try await api.setPlan(.savings(.init(mode: .fixed, value: 0, fromAccountId: nil, toAccountId: nil)))
    }
  }

  @Test("voiding an entry with a person on it gives back what they owed")
  func voidRestoresPerson() async throws {
    let api = MockNettAPI()
    let before = try #require(try await api.people().first { $0.personId == SampleData.Ids.ama }).balances
    let lent = try await api.addTransaction(
      AddTransactionInput(
        amount: lkr(200_000), direction: .out, description: "Lunch for Ama", accountId: SampleData.Ids.cash,
        personId: SampleData.Ids.ama))
    let owed = try #require(try await api.people().first { $0.personId == SampleData.Ids.ama }).balances
    #expect(owed != before)
    try await api.voidTransaction(id: lent.id, reason: "added by mistake")
    #expect(try #require(try await api.people().first { $0.personId == SampleData.Ids.ama }).balances == before)
  }

  @Test("an answer saves its rule unless told not to, as the server")
  func saveAsRuleDefault() async throws {
    let api = MockNettAPI()
    let queue = try await api.reviewQueue(limit: nil)
    let question = try #require(queue.singles.first { $0.options.contains { $0.rulable } })
    let option = try #require(question.options.first { $0.rulable })
    let result = try await api.answerQuestion(id: question.id, .option(id: option.id, saveAsRule: nil, cashCountedMinor: nil))
    #expect(result.rule != nil)
  }

  @Test("profile patches validate and clear the name with null")
  func profile() async throws {
    let api = MockNettAPI()
    let updated = try await api.updateMe(ProfilePatch(displayName: .value("  Dee  "), digestHour: 7))
    #expect(updated.displayName == "Dee" && updated.digestHour == 7 && updated.cashCheckWeekday == 0)
    #expect(try await api.updateMe(ProfilePatch(displayName: .null)).displayName == nil)
    await MockCheck.fails("invalidInput") { try await api.updateMe(ProfilePatch(digestHour: 24)) }
    await MockCheck.fails("invalidInput") { try await api.updateMe(ProfilePatch(cashCheckWeekday: 7)) }
    await MockCheck.fails("invalidInput") { try await api.updateMe(ProfilePatch()) }  // an empty patch, as the server
    await MockCheck.fails("invalidInput") { try await api.updateMe(ProfilePatch(onboarding: OnboardingPatch())) }
  }

  @Test("setup flags merge in: continued as sent, done when continued or the thing exists")
  func onboardingFlags() async throws {
    let api = MockNettAPI()
    let reopened = try await api.updateMe(
      ProfilePatch(onboarding: OnboardingPatch(shortcutDone: false, agentDone: true, dismissed: false)))
    #expect(!reopened.onboarding.dismissed)
    #expect(!reopened.onboarding.continued.shortcutDone && reopened.onboarding.shortcutDone, "a device exists")
    #expect(reopened.onboarding.continued.agentDone && reopened.onboarding.agentDone)
    #expect(reopened.onboarding.continued.accountsDone, "a flag not sent is left as it was")
    #expect(try await api.me().onboarding == reopened.onboarding)
  }

  @Test("one open question by id, a group member too; a closed one is not found")
  func questionById() async throws {
    let api = MockNettAPI()
    let queue = try await api.reviewQueue(limit: nil)
    let single = try #require(queue.singles.first)
    #expect(try await api.question(id: single.id) == single)
    try await api.dismissQuestion(id: single.id)
    await MockCheck.fails("notFound") { try await api.question(id: single.id) }
    await MockCheck.fails("notFound") { try await api.question(id: "00000000-0000-4000-8000-0000000000ff") }
  }

  @Test("devices and push tokens: created once with a token, revoked, refused in the demo")
  func devices() async throws {
    let api = MockNettAPI()
    let created = try await api.createDevice(name: "iPhone 16")
    #expect(created.token.hasPrefix(created.item.tokenPrefix) && created.item.revokedAt == nil)
    try await api.revokeDevice(id: created.item.id)
    #expect(try await api.devices().first { $0.id == created.item.id }?.revokedAt != nil)
    await MockCheck.fails("notFound") { try await api.revokeDevice(id: "nope") }
    await MockCheck.fails("invalidInput") { try await api.createDevice(name: "") }
    try await api.registerPushToken(PushTokenInput(token: String(repeating: "a1", count: 32), environment: .development))
    await MockCheck.fails("invalidInput") { try await api.registerPushToken(PushTokenInput(token: "xyz", environment: .production)) }
    try await api.unregisterPushToken(String(repeating: "a1", count: 32))
    await api.setDemo(true)
    await MockCheck.fails("permissionDenied") { try await api.createDevice(name: "iPhone 16") }
    await MockCheck.fails("permissionDenied") {
      try await api.registerPushToken(PushTokenInput(token: String(repeating: "b2", count: 32), environment: .development))
    }
  }

  @Test("agent tokens and OAuth grants; every write lands in the audit log, newest first")
  func agentsAndAudit() async throws {
    let api = MockNettAPI()
    let token = try await api.createAgentToken(CreateAgentTokenInput(name: "Script", scope: .readWrite, expiresInDays: 30))
    #expect(token.item.expiresAt == SampleData.now.addingTimeInterval(30 * 86_400))
    await MockCheck.fails("invalidInput") { try await api.createAgentToken(CreateAgentTokenInput(name: "x", scope: .read, expiresInDays: 0)) }
    await MockCheck.fails("invalidInput") { try await api.createAgentToken(CreateAgentTokenInput(name: "x", scope: .unknown("admin"))) }
    try await api.revokeAgentToken(id: token.item.id)
    try await api.revokeOAuthGrant(id: SampleData.Ids.assistantGrant)
    let agents = try await api.agents()
    #expect(agents.tokens.first { $0.id == token.item.id }?.revokedAt != nil && agents.grants.first?.revokedAt != nil)
    await MockCheck.fails("notFound") { try await api.revokeOAuthGrant(id: "nope") }
    let audit = try await api.audit(limit: 3, before: nil)
    #expect(audit.map(\.action) == ["app.revoke_grant", "app.revoke_agent_token", "app.create_agent_token"])
    #expect(audit.allSatisfy { $0.actorLabel == "nett for iPhone" })
    let older = try await api.audit(limit: 50, before: Int(audit[2].id))
    #expect(older.first?.id == 1_006 && older.count == 7)
    await MockCheck.fails("invalidInput") { try await api.audit(limit: 500, before: nil) }
  }

  // MARK: Plumbing

  @Test("failNext fails exactly the next call, and a failed write changes nothing")
  func failureInjection() async throws {
    let api = MockNettAPI()
    await api.failNext(with: .offline)
    await api.failNext(with: .rateLimited(retryAfter: 5))
    await MockCheck.fails("offline") { try await api.home(queueLimit: nil) }
    await MockCheck.fails("rateLimited") {
      try await api.addTransaction(AddTransactionInput(amount: lkr(1_000), direction: .out, description: "Tea"))
    }
    _ = try await api.home(queueLimit: nil)
    let before = try await api.transactions(TransactionFilter(limit: 200)).items.count
    await MockCheck.fails("notFound") {
      try await api.addTransaction(AddTransactionInput(amount: lkr(1_000), direction: .out, description: "Tea", projectId: "nope"))
    }
    #expect(try await api.transactions(TransactionFilter(limit: 200)).items.count == before)
    #expect(await api.calls.prefix(3) == ["home", "addTransaction", "home"])
  }

  @Test("latency delays every call by at least the configured time")
  func latency() async throws {
    let api = MockNettAPI(latency: .milliseconds(40))
    let clock = ContinuousClock()
    let start = clock.now
    _ = try await api.me()
    #expect(clock.now - start >= .milliseconds(40))
    await api.setLatency(.zero)
    _ = try await api.me()
    #expect(await api.calls == ["me", "me"])
  }

  @Test("query limits are validated like the server's")
  func limits() async throws {
    let api = MockNettAPI()
    await MockCheck.fails("invalidInput") { try await api.home(queueLimit: 21) }
    await MockCheck.fails("invalidInput") { try await api.reviewQueue(limit: 0) }
    #expect(try await api.reviewQueue(limit: 1).singles.count == 1)
    #expect(try await api.home(queueLimit: 1).queue.groups.count == 1)
  }
}
