import Foundation
import Testing

@testable import NettKit

/// Where a preview in Something else came from: "From what Nett remembers" belongs to the
/// remembered split's own preview only, never to one worked out from the person's words after it
/// (docs/ai.md §3.6, §7: the source is said in words, and it must be the right one).
@Suite("Questions: a preview says where it came from")
@MainActor
struct RememberedPreviewSourceTests {
  /// The mock, an open question about one payment, and a model opened on its remembered split.
  func openedOnRemembered() async throws -> (MockNettAPI, ExplainModel) {
    let api = MockNettAPI()
    let card = try #require(try await api.reviewQueue(limit: 50).singles.first {
      $0.transaction != nil && ($0.kind == .categorize || $0.kind == .transferOrSpend)
    })
    let remembered = try await api.rememberSplit(forQuestion: card.id)
    return (api, ExplainModel(api: api, questionId: card.id, remembered: remembered))
  }

  /// Writes `text`, asks, and waits for the answer (the mock answers at once without latency).
  func workedOut(_ model: ExplainModel, _ text: String) async -> ExplainResult? {
    model.text = text
    model.explain()
    for _ in 0..<200 where model.isWorking { await Task.yield() }
    guard case .proposal(let result) = model.phase else { return nil }
    return result
  }

  @Test("Write it another way, then Work it out: the new preview doesn't claim it came from memory")
  func rewriteThenWorkOut() async throws {
    let (_, model) = try await openedOnRemembered()
    model.rewrite()
    _ = try #require(await workedOut(model, "Split it with Ama"), "a fresh preview from the words")
    #expect(model.rememberedFact == nil, "this preview came from what the person wrote, not from memory")
  }

  @Test("a remembered preview that moved on, then Work it out: the new preview doesn't claim memory")
  func movedOnThenWorkOut() async throws {
    let (api, model) = try await openedOnRemembered()
    guard case .proposal(let shown) = model.phase else {
      Issue.record("the model opens on the remembered preview")
      return
    }
    // Another device answers the remembered proposal, so the version this one shows is behind.
    _ = try await api.answerProposal(id: shown.proposalId, AnswerProposalInput(text: "Answered on another device"))
    #expect(await model.confirm() == nil)
    #expect(model.phase == .writing)
    _ = try #require(await workedOut(model, "Split it with Ama"), "a fresh preview from the words")
    #expect(model.rememberedFact == nil, "this preview came from what the person wrote, not from memory")
  }
}
