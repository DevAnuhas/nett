import Foundation
import Testing

@testable import NettKit

/// The preview in words (docs/ai.md §5.5), on the contract's acceptance example.
@Suite("Questions: a proposal's preview in words")
struct ProposalLinesTests {
  static func today() throws -> LocalDate { try #require(LocalDate("2026-12-05")) }

  @Test("the acceptance example: a new person, the owner's share and each person's, two repayments, cash and three balances")
  func acceptanceExample() throws {
    let result = try ModelFixture.decode(ExplainResult.self, "ai-explain-result")
    let lines = ProposalLines.lines(result.preview, today: try Self.today())
    #expect(lines.map(\.title) == [
      "New person: Nimal",
      "Your share, filed under Subscriptions",
      "Ama’s share, already paid back",
      "Kamal’s share, already paid back",
      "Nimal’s share, already paid back",
      "Ama paid you back",
      "Kamal paid you back",
      "Cash from Nimal",
      "Ama: settled, no change to what they owe",
      "Kamal: settled, no change to what they owe",
      "Nimal: settled, no change to what they owe",
    ])
    #expect(lines[1].amount == Money(minor: 100_000, currency: "LKR"), "Money, so it is spoken as money")
    #expect(lines[1].detail == "SAMPLE CLOUD HOSTING · 28 Nov", "the app's short date")
    #expect(lines[0].amount == nil && lines[8].amount == nil, "no money moves on these lines")
    #expect(lines.map(\.id) == Array(0..<lines.count))
  }

  @Test("an unknown draft is said as one this version can't show")
  func unknown() throws {
    let result = try JSONDecoder.nett.decode(ExplainResult.self, from: ModelFixture.member("unknownDraft", of: "ai-samples"))
    #expect(ProposalLines.lines(result.preview, today: try Self.today()).map(\.title) == [ProposalLines.unknownLine])
  }

  @Test("a balance change reads true whatever was owed before: more, or less, never 'you owe'")
  func balances() throws {
    let ama = ProposalPerson.existing(personId: "p1", name: "Ama")
    let lines = ProposalLines.lines(
      [
        .personBalance(person: ama, change: Money(minor: 5_000, currency: "LKR")),
        .personBalance(person: ama, change: Money(minor: -100_000, currency: "LKR")),
      ], today: try Self.today())
    #expect(lines.map(\.title) == ["Ama owes you this much more", "Ama owes you this much less"])
    #expect(lines[1].amount == Money(minor: 100_000, currency: "LKR"), "unsigned: the title says which way")
  }

  @Test("cash whose direction this build doesn't know names no direction")
  func unknownCashDirection() throws {
    let nimal = ProposalPerson.existing(personId: "p2", name: "Nimal")
    let cash = CashDraft(
      date: "2026-11-30", person: nimal, amount: Money(minor: 1_000, currency: "LKR"),
      direction: CashDirection(rawValue: "swapped"), accountId: "a1", accountName: "Cash")
    #expect(ProposalLines.lines([.cash(cash)], today: try Self.today()).map(\.title) == ["Cash between you and Nimal"])
  }
}
