import Foundation
import Testing
@testable import NettKit

@Suite("Rules: track record, confirmation and undo")
@MainActor
struct RulesTests {
  private let today = LocalDate("2026-12-04")!
  private let colombo = TimeZone(identifier: "Asia/Colombo")!

  private func rule(hits: Int, lastHit: Date? = nil, via: RuleOrigin = .answer, undoneAt: Date? = nil) -> RuleView {
    RuleView(
      id: "r", summary: #"Merchant equals "SAMPLE CAFE" -> Eating out"#, matchField: .merchant, matchOp: .equals,
      pattern: "SAMPLE CAFE", direction: .debit, action: .classify(.categorize(categoryId: "c")), hitCount: hits,
      lastHitAt: lastHit, active: undoneAt == nil, createdVia: via, createdAt: Date(timeIntervalSince1970: 1_791_000_000),
      undoneAt: undoneAt)
  }

  @Test("usage and origin in the web's words")
  func wording() {
    let lastHit = Date(timeIntervalSince1970: 1_796_329_800)  // 4 Dec in Colombo, 3 Dec in UTC
    #expect(RuleWording.usage(rule(hits: 0), today: today, timeZone: colombo) == "Not used yet")
    #expect(RuleWording.usage(rule(hits: 3), today: today, timeZone: colombo) == "Not used yet")
    #expect(RuleWording.usage(rule(hits: 1, lastHit: lastHit), today: today, timeZone: colombo) == "Filed 1 transaction, last on 4 Dec")
    #expect(RuleWording.usage(rule(hits: 3, lastHit: lastHit), today: today, timeZone: .gmt) == "Filed 3 transactions, last on 3 Dec")
    #expect(RuleWording.origin(rule(hits: 0), today: today, timeZone: colombo) == "From your answer, 3 Oct")
    #expect(RuleWording.origin(rule(hits: 0, via: .agent), today: today, timeZone: colombo).hasPrefix("Added by your agent"))
    #expect(RuleWording.origin(rule(hits: 0, via: .manual), today: today, timeZone: colombo).hasPrefix("Written by you"))
    #expect(RuleWording.origin(rule(hits: 0, via: .seed), today: today, timeZone: colombo).hasPrefix("Part of the demo"))
    #expect(RuleWording.undone(rule(hits: 0, undoneAt: lastHit), today: today, timeZone: colombo) == "Undone 4 Dec")
    #expect(RuleWording.undone(rule(hits: 0), today: today, timeZone: colombo) == "Undone")
  }

  @Test("the confirmation states how many payments go back to Questions")
  func confirmation() {
    #expect(RuleWording.confirmMessage(rule(hits: 0)) == #"Merchant equals "SAMPLE CAFE" -> Eating out. It has not filed anything yet."#)
    #expect(RuleWording.confirmMessage(rule(hits: 1)).hasSuffix("The transaction it filed goes back to Questions."))
    #expect(RuleWording.confirmMessage(rule(hits: 5)).hasSuffix("The 5 transactions it filed go back to Questions."))
    #expect(RuleWording.confirmTitle == "Undo this rule?")
    #expect(RuleWording.confirmButton == "Undo rule" && RuleWording.keepButton == "Keep it")
  }

  @Test("after the undo, the server's count", arguments: [
    (0, "Rule removed"), (1, "Rule removed. 1 transaction is back in Questions."),
    (4, "Rule removed. 4 transactions are back in Questions."),
  ])
  func undoneMessages(count: Int, expected: String) {
    #expect(RuleWording.undoneMessage(revertedCount: count) == expected)
  }

  @Test("the list splits active and undone rules, and undoing one reports the server's count")
  func model() async throws {
    let api = MockNettAPI()
    let model = RulesModel(api: api)
    await model.load()
    #expect(model.loadError == nil && model.hasLoaded)
    #expect(model.active.count == 2 && model.undone.map(\.id) == [SampleData.Ids.bookshopRule])
    let supermarket = try #require(model.active.first { $0.id == SampleData.Ids.supermarketRule })
    try await model.undo(supermarket)
    let reverted = supermarket.hitCount
    #expect(model.lastResult == RuleWording.undoneMessage(revertedCount: reverted))
    #expect(model.lastSentToQuestions == (reverted > 0))
    #expect(model.active.count == 1 && model.undone.count == 2)
    #expect(model.undoingId == nil)
    model.clearLastResult()
    #expect(model.lastResult == nil && !model.lastSentToQuestions)
  }

  @Test("undoing an already undone rule comes back as a conflict")
  func conflict() async throws {
    let model = RulesModel(api: MockNettAPI())
    await model.load()
    let undone = try #require(model.undone.first)
    do {
      try await model.undo(undone)
      Issue.record("expected a conflict")
    } catch {
      #expect(error.mockCaseName == "conflict")
    }
    #expect(model.lastResult == nil)
  }
}
