import Foundation
import Testing
@testable import NettKit

@MainActor
@Suite("Add: spend and money in")
struct AddEntryModelTests {
  private func loaded(_ direction: MoneyDirection, _ api: MockNettAPI = MockNettAPI()) async -> AddEntryModel {
    let model = AddEntryModel(direction: direction, api: api, now: { SampleData.now })
    await model.load()
    return model
  }

  private func type(_ text: String, into model: AddEntryModel) {
    let accepted = model.amount.paste(text)
    #expect(accepted)
  }

  @Test("nothing is sent until asked")
  func nothingOnLoad() async {
    let api = MockNettAPI()
    _ = await loaded(.out, api)
    #expect(await !api.calls.contains("addTransaction"))
  }

  @Test("a spend starts from Cash, today, in the owner's currency, asking later for the category")
  func spendDefaults() async {
    let model = await loaded(.out)
    #expect(model.phase == .ready)
    #expect(model.accountId == SampleData.Ids.cash)
    #expect(model.place?.name == "Cash")
    #expect(model.date == LocalDate("2026-12-03"))
    #expect(model.amount.currency == "LKR")
    #expect(model.categoryId == nil && model.asksCategory)
    #expect(model.problem == "Type an amount.")
    #expect(!model.canSave)
    #expect(model.primaryLabel == "Add spend")
  }

  @Test("money in has no default place and must be told where it went")
  func moneyInNeedsPlace() async {
    let model = await loaded(.in)
    #expect(model.accountId == nil)
    type("2000", into: model)
    #expect(model.problem == "Pick where the money went in.")
    #expect(!model.options.places.contains { $0.kind == .creditCard })
    #expect(model.asksIncomeSource && !model.asksCategory)
  }

  @Test("the button names the outcome")
  func primaryLabel() async {
    let spend = await loaded(.out)
    type("850", into: spend)
    #expect(spend.primaryLabel == "Add Rs 850.00 spend")
    let moneyIn = await loaded(.in)
    type("2000.5", into: moneyIn)
    #expect(moneyIn.primaryLabel == "Add Rs 2,000.50 money in")
  }

  @Test("a spend with a category is sent as typed, and Undo voids it")
  func spendAndUndo() async throws {
    let api = MockNettAPI()
    let model = await loaded(.out, api)
    type("850", into: model)
    model.description = "  lunch "
    model.categoryId = SampleData.Ids.eatingOut
    let input = try #require(model.input())
    #expect(input.amount == Money(minor: 85_000, currency: "LKR"))
    #expect(input.direction == .out && input.description == "lunch" && input.date == "2026-12-03")
    #expect(input.accountId == SampleData.Ids.cash && input.categoryId == SampleData.Ids.eatingOut)
    #expect(input.personId == nil && input.split == nil)
    let json = String(decoding: try JSONEncoder.nett.encode(input), as: UTF8.self)
    #expect(!json.contains("source"), "the server records every app entry as manual")
    let added = try #require(await model.save())
    #expect(added.message == "Added Rs 850.00, lunch")
    let stored = try await api.transaction(id: added.transactionId)
    #expect(stored.counterpartLabel == "Eating out" && stored.state != .void)
    #expect(await model.undo(added))
    #expect(try await api.transaction(id: added.transactionId).state == .void)
    #expect(try await api.transaction(id: added.transactionId).voidReason == "added by mistake")
  }

  @Test("an empty description is saved as Payment, and the toast leaves it out")
  func emptyDescription() async throws {
    let model = await loaded(.out)
    type("120", into: model)
    #expect(model.input()?.description == "Payment")
    let added = try #require(await model.save())
    #expect(added.message == "Added Rs 120.00")
  }

  @Test("money in goes to the place and income source picked")
  func moneyIn() async throws {
    let api = MockNettAPI()
    let model = await loaded(.in, api)
    type("25000", into: model)
    model.accountId = SampleData.Ids.comBank
    model.incomeSourceId = SampleData.Ids.otherIncome
    let input = try #require(model.input())
    #expect(input.direction == .in && input.incomeAccountId == SampleData.Ids.otherIncome && input.categoryId == nil)
    #expect(input.description == "Money in")
    let added = try #require(await model.save())
    #expect(try await api.transaction(id: added.transactionId).amount == Money(minor: 2_500_000, currency: "LKR"))
  }

  @Test("a spend for a person is theirs to pay back; split, it is shared equally")
  func person() async throws {
    let model = await loaded(.out)
    type("4000", into: model)
    model.categoryId = SampleData.Ids.eatingOut
    model.personId = SampleData.Ids.ama
    #expect(!model.asksCategory)
    var input = try #require(model.input())
    #expect(input.personId == SampleData.Ids.ama && input.categoryId == nil && input.split == nil)
    model.splitsWithPerson = true
    #expect(model.asksCategory)
    input = try #require(model.input())
    #expect(input.split == Split(categoryId: SampleData.Ids.eatingOut, shares: [PersonShare(personId: SampleData.Ids.ama, weight: 1)], myWeight: 1))
    #expect(input.personId == nil && input.categoryId == nil)
    model.categoryId = nil
    #expect(model.problem == "Pick a category for your share.")
  }

  @Test("money in from a person is them paying back")
  func personPaysBack() async throws {
    let api = MockNettAPI()
    let model = await loaded(.in, api)
    type("1000", into: model)
    model.accountId = SampleData.Ids.comBank
    model.incomeSourceId = SampleData.Ids.salary
    model.personId = SampleData.Ids.kamal
    #expect(!model.asksIncomeSource)
    let input = try #require(model.input())
    #expect(input.personId == SampleData.Ids.kamal && input.incomeAccountId == nil)
    let added = try #require(await model.save())
    #expect(try await api.transaction(id: added.transactionId).counterpartLabel == "Kamal paid you back")
  }

  @Test("a project goes with the entry")
  func project() async throws {
    let model = await loaded(.out)
    let project = try #require(model.options.projects.first)
    type("500", into: model)
    model.projectId = project.id
    #expect(model.input()?.projectId == project.id)
  }

  @Test("the amount follows the place's currency and keeps what was typed")
  func currencyFollowsPlace() async throws {
    var typed = AmountInput(currency: "LKR")
    let accepted = typed.paste("12.5")
    #expect(accepted)
    let usd = AddEntryModel.moved(typed, to: "USD")
    #expect(usd.money == Money(minor: 1_250, currency: "USD") && usd.display == typed.display)
    #expect(AddEntryModel.moved(typed, to: "LKR") == typed)
    #expect(AddEntryModel.moved(AmountInput(currency: "LKR"), to: "USD").isEmpty)
    let model = await loaded(.out)
    type("12.5", into: model)
    model.accountId = SampleData.Ids.comBank
    #expect(model.amount.money == Money(minor: 1_250, currency: "LKR"))
  }

  @Test("future dates and long descriptions are refused in words")
  func validation() async {
    let model = await loaded(.out)
    type("10", into: model)
    model.date = LocalDate("2026-12-04")!
    #expect(model.problem == "The date can't be in the future.")
    model.date = LocalDate("2026-11-04")!
    model.description = String(repeating: "x", count: 201)
    #expect(model.problem == "Keep the description under 200 characters.")
    model.description = "ok"
    model.accountId = nil
    #expect(model.problem == "Pick where the money came from.")
  }

  @Test("a failed save says why and can be tried again")
  func saveFails() async throws {
    let api = MockNettAPI()
    let model = await loaded(.out, api)
    type("850", into: model)
    await api.failNext(with: .rateLimited(retryAfter: nil))
    #expect(await model.save() == nil)
    #expect(model.saveError == "Too many requests at once. Try again in a minute.")
    #expect(!model.isSaving && model.canSave)
    #expect(await model.save() != nil)
  }

  @Test("a failed load says why")
  func loadFails() async {
    let api = MockNettAPI()
    for _ in 0..<3 { await api.failNext(with: .offline) }
    let model = await loaded(.out, api)
    #expect(model.phase == .failed(APIError.offline.userMessage))
    #expect(!model.canSave)
  }

  @Test("a failed Undo says so")
  func undoFails() async throws {
    let api = MockNettAPI()
    let model = await loaded(.out, api)
    type("850", into: model)
    let added = try #require(await model.save())
    await api.failNext(with: .offline)
    #expect(await model.undo(added) == false)
    #expect(model.saveError == APIError.offline.userMessage)
  }
}
