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

  @Test("changing the category files it at once, and Undo files it back")
  func changeCategoryAndUndo() async throws {
    let api = MockNettAPI()
    let model = try await loaded(api, isBakery)
    #expect(model.currentCategory?.name == "Eating out")
    #expect(model.canChangeCategory)
    #expect(!model.categoryChoices.contains { $0.name == "Eating out" })
    let groceries = try #require(model.categories.first { $0.name == "Groceries" })
    let change = try #require(await model.changeCategory(to: groceries))
    #expect(change.message == "Filed as Groceries")
    #expect(model.detail?.counterpartLabel == "Groceries")
    #expect(model.work == nil)
    await model.undo(change)
    #expect(model.detail?.counterpartLabel == "Eating out")
    let stored = try await api.transaction(id: model.id)
    #expect(stored.counterpartLabel == "Eating out" && stored.rule == nil)
  }

  @Test("change category never saves a rule")
  func noRuleSaved() async throws {
    let api = MockNettAPI()
    let model = try await loaded(api, isBakery)
    let rulesBefore = try await api.rules().count
    let groceries = try #require(model.categories.first { $0.name == "Groceries" })
    _ = await model.changeCategory(to: groceries)
    #expect(try await api.rules().count == rulesBefore)
  }

  @Test("a failed change says why and leaves the transaction as it was")
  func changeFails() async throws {
    let api = MockNettAPI()
    let model = try await loaded(api, isBakery)
    let groceries = try #require(model.categories.first { $0.name == "Groceries" })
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
