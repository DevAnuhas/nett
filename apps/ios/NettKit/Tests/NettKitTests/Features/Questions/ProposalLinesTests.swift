import Foundation
import Testing

@testable import NettKit

/// The preview in words (docs/ai.md §5.5), on the contract's acceptance example.
@Suite("Questions: a proposal's preview in words")
struct ProposalLinesTests {
  @Test("the acceptance example: a new person, the owner's share and each person's, two repayments, cash and three balances")
  func acceptanceExample() throws {
    let result = try ModelFixture.decode(ExplainResult.self, "ai-explain-result")
    let lines = ProposalLines.lines(result.preview)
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
    #expect(lines[1].amount == MoneyFormatter.format(Money(minor: 100_000, currency: "LKR"), sign: .never))
    #expect(lines[0].amount == nil && lines[8].amount == nil, "no money moves on these lines")
    #expect(lines.map(\.id) == Array(0..<lines.count))
  }

  @Test("an unknown draft is said as one this version can't show")
  func unknown() throws {
    let result = try JSONDecoder.nett.decode(ExplainResult.self, from: ModelFixture.member("unknownDraft", of: "ai-samples"))
    #expect(ProposalLines.lines(result.preview).map(\.title) == [ProposalLines.unknownLine])
  }

  @Test("a balance that changes says which way")
  func balances() {
    let ama = ProposalPerson.existing(personId: "p1", name: "Ama")
    let lines = ProposalLines.lines([
      .personBalance(person: ama, change: Money(minor: 5_000, currency: "LKR")),
      .personBalance(person: ama, change: Money(minor: -5_000, currency: "LKR")),
    ])
    #expect(lines.map(\.title) == ["Ama owes you this much more", "You owe Ama this much more"])
  }
}
