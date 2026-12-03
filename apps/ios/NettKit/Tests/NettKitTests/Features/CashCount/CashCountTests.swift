import Foundation
import Testing
@testable import NettKit

@Suite("Cash count: the gap in words, recording and Undo (§5.4)")
@MainActor
struct CashCountTests {
  private let lkr = { (minor: Int64) in Money(minor: minor, currency: "LKR") }

  private func result(expected: Int64, counted: Int64, currency: String = "LKR") -> CashCountResult {
    CashCountResult(
      countId: "c", expected: Money(minor: expected, currency: currency), counted: Money(minor: counted, currency: currency),
      gap: Money(minor: expected - counted, currency: currency), transactionId: expected == counted ? nil : "t")
  }

  @Test("the live sentence explains what the gap will be recorded as")
  func previews() {
    #expect(CashCountWording.preview(expected: lkr(500_000), counted: lkr(450_000)) == "Rs 500.00 less than expected: recorded as untracked cash spending")
    #expect(CashCountWording.preview(expected: lkr(450_000), counted: lkr(500_000)) == "Rs 500.00 more than expected: recorded as cash found")
    #expect(CashCountWording.preview(expected: lkr(450_000), counted: lkr(450_000)) == "Same as expected: nothing is posted, the count is saved.")
    #expect(CashCountWording.recordLabel(counted: lkr(450_000)) == "Record Rs 4,500.00 counted")
  }

  @Test("results use the web's words")
  func summaries() {
    #expect(
      CashCountWording.summary(result(expected: 325_000, counted: 325_000))
        == .init(tone: .match, title: "Matches to the cent", detail: "Your wallet and nett agree.", gap: lkr(0)))
    let short = CashCountWording.summary(result(expected: 325_000, counted: 300_000))
    #expect(short.tone == .short && short.title == "Rs 250.00 went untracked" && short.gap == lkr(25_000))
    #expect(short.detail == "Filed as Cash, untracked, so the balance matches your wallet. Count again any time.")
    let over = CashCountWording.summary(result(expected: 325_000, counted: 340_000))
    #expect(over.tone == .over && over.title == "Rs 150.00 more than expected" && over.gap == lkr(15_000))
    #expect(CashCountWording.summary(result(expected: 10_000, counted: 9_000, currency: "USD")).title == "$10.00 went untracked")
  }

  @Test("the Undo message says what was counted and what was posted")
  func undoMessages() {
    #expect(
      CashCountWording.undoMessage(result(expected: 500_000, counted: 450_000))
        == "Counted Rs 4,500.00 · Rs 500.00 untracked · Undo keeps the count in history")
    #expect(
      CashCountWording.undoMessage(result(expected: 450_000, counted: 500_000))
        == "Counted Rs 5,000.00 · Rs 500.00 found · Undo keeps the count in history")
    #expect(CashCountWording.undoMessage(counted: Today.lkr(450_000)) == "Counted Rs 4,500.00 · Undo keeps the count in history")
    let accounts = SampleData.accountsView.accounts
    let cash = accounts.first { $0.id == SampleData.Ids.cash }
    #expect(CashCountWording.expectedCash(in: accounts, currency: "LKR") == cash?.balances.first)
    #expect(CashCountWording.expectedCash(in: [], currency: "LKR") == Today.lkr(0))
    #expect(CashCountWording.undoMessage(result(expected: 1, counted: 1)) == "Counted Rs 0.01")
  }

  @Test("the cash place: the requested one when it is cash, else the cash wallet")
  func choosingThePlace() {
    let accounts = SampleData.accountsView.accounts
    #expect(CashCountModel.cashPlace(in: accounts, id: nil)?.id == SampleData.Ids.cash)
    #expect(CashCountModel.cashPlace(in: accounts, id: SampleData.Ids.cash)?.id == SampleData.Ids.cash)
    #expect(CashCountModel.cashPlace(in: accounts, id: SampleData.Ids.comBank) == nil)
  }

  @Test("loading shows what nett expects; nothing records before a count is typed")
  func loading() async {
    let model = CashCountModel(api: MockNettAPI())
    await model.load()
    #expect(model.expected == lkr(450_000))
    #expect(model.preview == nil && !model.canRecord && model.recordLabel == "Record count")
    model.input.press(.digit(4))
    model.input.press(.digit(0))
    model.input.press(.digit(0))
    model.input.press(.digit(0))
    #expect(model.canRecord)
    #expect(model.recordLabel == "Record Rs 4,000.00 counted")
    #expect(model.preview == "Rs 500.00 less than expected: recorded as untracked cash spending")
  }

  @Test("a non-cash place can't be counted")
  func wrongPlace() async {
    let model = CashCountModel(api: MockNettAPI(), accountId: SampleData.Ids.comBank)
    await model.load()
    #expect(model.loadError?.mockCaseName == "notFound")
    #expect(!model.canRecord)
  }

  @Test("recording posts the gap once; Undo voids what it posted")
  func recordAndUndo() async throws {
    let api = MockNettAPI()
    let model = CashCountModel(api: api)
    await model.load()
    let pasted = model.input.paste("4,000")
    #expect(pasted)
    try await model.record()
    let result = try #require(model.result)
    #expect(result.gap == lkr(50_000) && result.counted == lkr(400_000))
    let transactionId = try #require(result.transactionId)
    #expect(!model.canRecord, "one count per sheet")
    try await model.record()
    #expect(await api.calls.filter { $0 == "recordCashCount" }.count == 1)
    try await model.undo()
    #expect(try await api.transaction(id: transactionId).state == .void)
  }

  @Test("a matching count posts nothing, so there is nothing to undo")
  func matchingCount() async throws {
    let api = MockNettAPI()
    let model = CashCountModel(api: api)
    await model.load()
    let pasted = model.input.paste("4,500")
    #expect(pasted)
    try await model.record()
    #expect(model.result?.transactionId == nil)
    try await model.undo()
    #expect(await !api.calls.contains("voidTransaction"))
  }

  @Test("a failed recording leaves the sheet ready to try again")
  func failedRecording() async {
    let api = MockNettAPI()
    let model = CashCountModel(api: api)
    await model.load()
    let pasted = model.input.paste("10")
    #expect(pasted)
    await api.failNext(with: .offline)
    do {
      try await model.record()
      Issue.record("expected offline")
    } catch {
      #expect(error == .offline)
    }
    #expect(model.result == nil && model.canRecord && !model.isRecording)
  }
}
