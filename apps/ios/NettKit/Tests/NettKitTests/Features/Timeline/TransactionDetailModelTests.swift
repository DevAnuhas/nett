import Foundation
import Testing
@testable import NettKit

@MainActor
@Suite("Timeline: the transaction detail view model")
struct TransactionDetailModelTests {
  private func loaded(_ api: MockNettAPI, _ pick: (TransactionDetail) -> Bool) async throws -> TransactionDetailModel {
    let id = try #require(SampleData.transactionDetails.first(where: pick)?.id)
    let model = TransactionDetailModel(id: id, api: api, now: { SampleData.now })
    await model.load()
    try #require(model.phase == .loaded)
    return model
  }

  private func isBakery(_ detail: TransactionDetail) -> Bool { detail.merchant == "SAMPLE BAKERY" }

  @Test("loading reads the transaction in the owner's time zone with its plain words")
  func load() async throws {
    let model = try await loaded(MockNettAPI(), isBakery)
    #expect(model.title == "SAMPLE BAKERY")
    #expect(model.subtitle == "Eating out, 2 Dec")
    #expect(model.timeZone.identifier == "Asia/Colombo")
    #expect(model.stateLine != nil)
    #expect(model.categories.contains { $0.name == "Groceries" })
    #expect(model.shareSummary?.hasPrefix("SAMPLE BAKERY\n−Rs 650.00") == true)
  }

  @Test("a transaction that is not there says so")
  func notFound() async {
    let model = TransactionDetailModel(id: "missing", api: MockNettAPI(), now: { SampleData.now })
    await model.load()
    #expect(model.phase == .failed("No transaction missing."))
    #expect(model.title == "Transaction")
  }

  private func isFiledCafe(_ detail: TransactionDetail) -> Bool {
    detail.merchant == "SAMPLE CAFE" && !detail.hasOpenQuestion
  }

  /// Picks `name` in the sheet and waits for what filing there will do.
  private func pick(_ name: String, in model: TransactionDetailModel) async throws -> NamedRef {
    let category = try #require(model.categories.first { $0.name == name })
    await model.checkRefile(category)
    return category
  }

  @Test("change category says what the rule will file, files it, and Undo takes it all back")
  func changeCategoryAndUndo() async throws {
    let api = MockNettAPI()
    let model = try await loaded(api, isBakery)
    #expect(model.currentCategory?.name == "Eating out" && model.canChangeCategory)
    #expect(!model.categoryChoices.contains { $0.name == "Eating out" })
    let groceries = try await pick("Groceries", in: model)
    #expect(model.refileConsequence == #"Saves a rule: Merchant equals "SAMPLE BAKERY" -> Groceries. It files new payments like this from now on; ones already filed stay as they are."#)
    let change = try #require(await model.changeCategory(to: groceries))
    #expect(change.message == "Filed as Groceries · Saved as a rule")
    #expect(model.detail?.counterpartLabel == "Groceries" && model.work == nil && model.refileCheck == nil)
    #expect(await model.undo(change) == .undone(announcement: nil))
    let stored = try await api.transaction(id: model.id)
    #expect(stored.counterpartLabel == "Eating out" && stored.rule == nil && model.detail?.counterpartLabel == "Eating out")
    let rule = try #require(try await api.rules().first { $0.id == change.rule?.id })
    #expect(!rule.active && rule.createdVia == .manual)
  }

  @Test("a cash count's gap is never offered Change category (the server refuses it)")
  func cashGapNotOffered() async throws {
    let model = try await loaded(MockNettAPI()) { $0.kind == .cashGap }
    #expect(model.currentCategory == nil && !model.canChangeCategory)
  }

  @Test("a rule the owner already had is reused, and Undo files the payment back but leaves the rule")
  func reusedRuleSurvivesUndo() async throws {
    let api = MockNettAPI()
    let first = try await loaded(api, isBakery)
    let saved = try #require(await first.changeCategory(to: try await pick("Groceries", in: first)))
    #expect(saved.rule?.created == true)
    // Moved back by hand (no rule), then changed to Groceries again: the same rule files it.
    _ = try await api.editTransaction(
      id: first.id, EditTransactionInput(classify: .classify(.categorize(categoryId: saved.from.id)), saveAsRule: false))
    let model = try await loaded(api, isBakery)
    let again = try #require(await model.changeCategory(to: try await pick("Groceries", in: model)))
    #expect(again.rule?.created == false && again.rule?.id == saved.rule?.id)
    #expect(again.message == "Filed as Groceries · Uses a rule you already have")
    // Never more than the change did: only the payment goes back; the owner's rule stays.
    #expect(await model.undo(again) == .undone(announcement: "Filed back under Eating out · the rule stays"))
    let rule = try #require(try await api.rules().first { $0.id == saved.rule?.id })
    #expect(rule.active && model.detail?.counterpartLabel == "Eating out")
  }

  @Test("re-filing a payment files the ones waiting with it, as the sheet said; Undo sends them back to Questions")
  func refileFilesWaiting() async throws {
    let api = MockNettAPI()
    let model = try await loaded(api, isFiledCafe)
    let waitingBefore = try await api.reviewQueue(limit: 200)
    let groceries = try await pick("Groceries", in: model)
    #expect(model.refileConsequence == #"Saves a rule: Merchant equals "SAMPLE CAFE" -> Groceries. It also files the 5 payments waiting in Questions; ones already filed stay as they are."#)
    let change = try #require(await model.changeCategory(to: groceries))
    #expect(change.message == "Filed as Groceries · Saved as a rule · It also filed 5 more")
    #expect(try await api.reviewQueue(limit: 200).groups.allSatisfy { $0.label != "SAMPLE CAFE" })
    #expect(await model.undo(change) == .undone(announcement: "Rule removed. 5 transactions are back in Questions."))
    #expect(try await api.reviewQueue(limit: 200) == waitingBefore)
  }

  @Test("filing waits until the sheet has said what it does for that very category")
  func fileOnlyWhenChecked() async throws {
    let api = MockNettAPI()
    let model = try await loaded(api, isBakery)
    let groceries = try #require(model.categories.first { $0.name == "Groceries" })
    #expect(!model.canFile(as: groceries) && model.refileConsequence == nil)
    #expect(await model.changeCategory(to: groceries) == nil)
    let health = try await pick("Health", in: model)
    #expect(model.canFile(as: health) && !model.canFile(as: groceries))
    #expect(await api.calls.filter { $0 == "refile" }.isEmpty)
  }

  @Test("a check that fails says why, and filing stays off until a check works")
  func checkFails() async throws {
    let api = MockNettAPI()
    let model = try await loaded(api, isBakery)
    await api.failNext(with: .offline)
    let groceries = try await pick("Groceries", in: model)
    #expect(model.refileCheck == .failed(groceries, APIError.offline.userMessage))
    #expect(model.refileConsequence == "Couldn't check what this files. \(APIError.offline.userMessage)")
    #expect(!model.canFile(as: groceries))
    #expect(model.failedRefileCheck == groceries, "the sheet offers Try again for that very category")
    await model.checkRefile(groceries)
    #expect(model.canFile(as: groceries))
    #expect(model.failedRefileCheck == nil, "checked: Try again goes")
  }

  @Test("a payment with nothing to match is filed alone, and Undo only files it back")
  func refileWithoutRule() async throws {
    let api = MockNettAPI()
    let added = try await api.addTransaction(
      AddTransactionInput(amount: TimelineFixture.lkr(42_000), direction: .out, description: "Q 7", categoryId: SampleData.Ids.eatingOut))
    let model = TransactionDetailModel(id: added.id, api: api, now: { SampleData.now })
    await model.load()
    let groceries = try await pick("Groceries", in: model)
    #expect(model.refileConsequence == "Files only this payment: Nett has nothing in it to match, so no rule is saved.")
    let rulesBefore = try await api.rules().count
    let change = try #require(await model.changeCategory(to: groceries))
    #expect(change.message == "Filed as Groceries" && change.rule == nil)
    #expect(try await api.rules().count == rulesBefore)
    let callsBefore = await api.calls.count
    #expect(await model.undo(change) == .undone(announcement: nil))
    #expect(Array(await api.calls.dropFirst(callsBefore)) == ["editTransaction"])
  }

  @Test("an Undo whose rule step fails changes nothing and Try again does it all")
  func undoRuleStepFails() async throws {
    let api = ScriptedAPI()
    let model = TransactionDetailModel(id: try #require(SampleData.transactionDetails.first(where: isBakery)?.id), api: api, now: { SampleData.now })
    await model.load()
    let groceries = try await pick("Groceries", in: model)
    let change = try #require(await model.changeCategory(to: groceries))
    await api.fail("undoRule", with: APIError.offline)
    #expect(await model.undo(change) == .failed(remaining: change, message: "Couldn't undo that. \(APIError.offline.userMessage)"))
    #expect(try await api.rules().first { $0.id == change.rule?.id }?.active == true)
    #expect(model.detail?.counterpartLabel == "Groceries")
    #expect(await model.undo(change) == .undone(announcement: nil))
    #expect(model.detail?.counterpartLabel == "Eating out")
  }

  @Test("an Undo whose re-file fails says the rule is gone, and Try again only re-files")
  func undoRefileStepFails() async throws {
    let api = ScriptedAPI()
    let model = TransactionDetailModel(id: try #require(SampleData.transactionDetails.first(where: isBakery)?.id), api: api, now: { SampleData.now })
    await model.load()
    let groceries = try await pick("Groceries", in: model)
    let change = try #require(await model.changeCategory(to: groceries))
    await api.fail("editTransaction", with: APIError.offline)
    let outcome = await model.undo(change)
    var remaining = change
    remaining.rule = nil
    #expect(outcome == .failed(remaining: remaining, message: "The rule is removed, but the payment is still under Groceries. \(APIError.offline.userMessage)"))
    #expect(try await api.rules().first { $0.id == change.rule?.id }?.active == false)
    let callsBefore = await api.base.calls.count
    #expect(await model.undo(remaining) == .undone(announcement: nil))
    #expect(Array(await api.base.calls.dropFirst(callsBefore)) == ["editTransaction"])
    #expect(model.detail?.counterpartLabel == "Eating out")
  }

  @Test("a failed change says why and leaves the transaction as it was")
  func changeFails() async throws {
    let api = MockNettAPI()
    let model = try await loaded(api, isBakery)
    let groceries = try await pick("Groceries", in: model)
    await api.failNext(with: .offline)
    #expect(await model.changeCategory(to: groceries) == nil)
    #expect(model.actionError == APIError.offline.userMessage)
    #expect(model.detail?.counterpartLabel == "Eating out")
  }

  @Test("change category is not offered with an open question, on a transfer, a split or a void")
  func changeNotOffered() async throws {
    let api = MockNettAPI()
    #expect(try await loaded(api) { $0.hasOpenQuestion }.canChangeCategory == false)
    #expect(try await loaded(api) { $0.kind == .transfer && !$0.hasOpenQuestion }.canChangeCategory == false)
    #expect(try await loaded(api) { $0.kind == .sharedBill }.canChangeCategory == false)
    let model = try await loaded(api) { $0.description == "Bus" }
    #expect(await model.voidTransaction())
    #expect(!model.canChangeCategory)
  }

  @Test("this never happened voids it, says why, and is not offered again")
  func void() async throws {
    let api = MockNettAPI()
    let model = try await loaded(api) { $0.description == "Bus" }
    #expect(model.canVoid)
    #expect(model.voidConfirmation == "Rs 60.00 at Bus stops counting in your balances and spending. It stays in your history as void. This can't be undone.")
    #expect(await model.voidTransaction())
    #expect(model.detail?.state == .void)
    #expect(model.stateLine == StateLine(tone: .neutral, text: "Void: never happened"))
    #expect(!model.canVoid)
    #expect(await model.voidTransaction() == false)
    #expect(await api.calls.filter { $0 == "voidTransaction" }.count == 1)
  }

  @Test("a statement-backed transaction is never offered void, and the API is not called")
  func voidNotOffered() async throws {
    let api = MockNettAPI()
    let model = try await loaded(api) { detail in detail.lines.contains { $0.clearState == .cleared } }
    #expect(!model.canVoid)
    #expect(await model.voidTransaction() == false)
    #expect(await !api.calls.contains("voidTransaction"))
  }

  @Test("a failed void says why")
  func voidFails() async throws {
    let api = MockNettAPI()
    let model = try await loaded(api) { $0.description == "Bus" }
    await api.failNext(with: .conflict("a transaction the bank statement confirms cannot be voided"))
    #expect(await model.voidTransaction() == false)
    #expect(model.actionError == "a transaction the bank statement confirms cannot be voided")
    #expect(model.detail?.state != .void)
  }

  @Test("undo rule states what goes back, then says what happened")
  func undoRule() async throws {
    let api = MockNettAPI()
    let model = try await loaded(api) { $0.merchant == "SAMPLE SUPERMARKET" && $0.rule != nil }
    let rule = try #require(model.detail?.rule)
    let hits = try #require(model.ruleHitCount)
    let confirmation = try #require(model.ruleConfirmation)
    #expect(confirmation.title == "Undo this rule?" && confirmation.button == "Undo rule")
    #expect(confirmation.message.hasPrefix("\(rule.summary). "))
    #expect(confirmation.message.hasSuffix(hits == 1 ? "goes back to Questions." : "\(hits) transactions it filed go back to Questions."))
    let message = try #require(await model.undoRule())
    #expect(message.hasPrefix("Rule removed"))
    #expect(model.detail?.rule == nil)
    #expect(model.ruleConfirmation == nil)
  }

  @Test("the rule toast counts what went back")
  func ruleMessages() {
    #expect(TransactionDetailModel.ruleRemovedMessage(count: 0) == "Rule removed")
    #expect(TransactionDetailModel.ruleRemovedMessage(count: 1) == "Rule removed. 1 transaction is back in Questions.")
    #expect(TransactionDetailModel.ruleRemovedMessage(count: 12) == "Rule removed. 12 transactions are back in Questions.")
  }

  @Test("the rule confirmation reads right for none, one, many and unknown hits")
  func ruleConfirmationCounts() {
    let summary = #"Merchant equals "SAMPLE CAFE" -> Eating out"#
    let text = { (hits: Int?) in TransactionDetailModel.ruleConfirmation(summary: summary, hits: hits).message }
    #expect(text(0) == "\(summary). It has not filed anything yet.")
    #expect(text(1) == "\(summary). The transaction it filed goes back to Questions.")
    #expect(text(5) == "\(summary). The 5 transactions it filed go back to Questions.")
    #expect(text(nil) == "\(summary). The transactions it filed go back to Questions.")
  }
}
