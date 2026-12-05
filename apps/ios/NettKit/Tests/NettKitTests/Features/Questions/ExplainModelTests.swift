import Foundation
import Testing

@testable import NettKit

/// "Something else" in the person's words, on the mock (docs/ai.md §5).
@Suite("Questions: Something else in your own words")
@MainActor
struct ExplainModelTests {
  /// A model on an open question about one payment, and the mock under it.
  func model(latency: Duration = .zero) async throws -> (ExplainModel, MockNettAPI, String) {
    let api = MockNettAPI(latency: latency)
    let card = try #require(try await api.reviewQueue(limit: 50).singles.first { $0.transaction != nil })
    return (ExplainModel(api: api, questionId: card.id), api, card.id)
  }

  /// Waits until the model has stopped working (the mock answers at once without latency).
  func settle(_ model: ExplainModel) async {
    for _ in 0..<200 where model.isWorking { await Task.yield() }
  }

  @Test("the words: trimmed, 1-1,000 characters; nothing is asked before")
  func words() async throws {
    let (model, api, _) = try await model()
    #expect(!model.canExplain)
    model.text = "   "
    #expect(!model.canExplain)
    model.text = String(repeating: "a", count: 1_001)
    #expect(!model.canExplain)
    model.text = "  Split it with my friend  "
    #expect(model.canExplain && ExplainModel.words(model.text) == "Split it with my friend")
    #expect(!(await api.calls.contains("explainQuestion")))
  }

  @Test("Work it out, then the exact preview, then Confirm writes it")
  func explainThenConfirm() async throws {
    let (model, api, questionId) = try await model()
    model.text = "Split it with my friend"
    model.explain()
    await settle(model)
    guard case .proposal(let result) = model.phase else {
      Issue.record("\(model.phase)")
      return
    }
    #expect(result.isConfirmable && model.canConfirm)
    #expect(!model.holdsSheet && model.confirmed == nil, "nothing written yet: the sheet may close")
    let confirmed = try #require(await model.confirm())
    #expect(confirmed.undo.version == result.version)
    #expect(model.holdsSheet && model.confirmed == confirmed, "written: closing must hand it back")
    guard case .confirmed(_, let offer) = model.phase else {
      Issue.record("\(model.phase)")
      return
    }
    #expect(offer != nil)
    #expect(!(await api.openQuestionIds().contains(questionId)))
  }

  @Test("Cancel while working goes back to the words, and a late answer is dropped")
  func cancel() async throws {
    let (model, _, _) = try await model(latency: .milliseconds(200))
    model.text = "Split it"
    model.explain()
    #expect(model.isWorking)
    model.cancel()
    #expect(model.phase == .writing && model.text == "Split it")
    try await Task.sleep(for: .milliseconds(400))
    #expect(model.phase == .writing, "the cancelled answer never lands")
  }

  @Test("an answer that arrives after Cancel is dropped, though the call went through")
  func lateAnswerDropped() async throws {
    let api = GatedAPI()
    let card = try #require(try await api.reviewQueue(limit: 50).singles.first { $0.transaction != nil })
    let model = ExplainModel(api: api, questionId: card.id)
    await api.hold(.explain)
    model.text = "Split it"
    model.explain()
    await api.arrived(.explain)
    model.cancel()
    await api.release(.explain)
    for _ in 0..<200 { await Task.yield() }
    #expect(model.phase == .writing && model.notice == nil, "the late proposal never shows")
  }

  @Test("with AI off the words stay, and the notice says why")
  func aiOff() async throws {
    let (model, api, _) = try await model()
    await api.setAIUnavailable(.off)
    model.text = "Split it"
    model.explain()
    await settle(model)
    #expect(model.phase == .writing && model.text == "Split it")
    #expect(model.notice == MockState.aiUnavailableMessage(.off))
  }

  @Test("a preview that moved on goes back to the words with a notice")
  func movedOn() async throws {
    let (model, api, _) = try await model()
    model.text = "Split it"
    model.explain()
    await settle(model)
    guard case .proposal(let result) = model.phase else {
      Issue.record("\(model.phase)")
      return
    }
    _ = try await api.answerProposal(id: result.proposalId, ExplainInput(text: "Answered on another device"))
    #expect(await model.confirm() == nil)
    #expect(model.phase == .writing && model.notice == ExplainModel.movedOn)
  }

  @Test("Remember saves the offer once, and leaves the confirmed step")
  func remember() async throws {
    let (model, api, _) = try await model()
    model.text = "Split it"
    model.explain()
    await settle(model)
    _ = await model.confirm()
    await model.remember()
    #expect(model.remembered != nil)
    #expect(try await api.memory().count == 1)
    guard case .confirmed(_, let offer) = model.phase else {
      Issue.record("\(model.phase)")
      return
    }
    #expect(offer == nil, "asked once")
  }

  @Test("Not now leaves the confirmed step with nothing remembered")
  func notNow() async throws {
    let (model, api, _) = try await model()
    model.text = "Split it"
    model.explain()
    await settle(model)
    _ = await model.confirm()
    model.declineRemember()
    guard case .confirmed(_, let offer) = model.phase else {
      Issue.record("\(model.phase)")
      return
    }
    #expect(offer == nil && model.remembered == nil)
    #expect(try await api.memory().isEmpty)
  }

  @Test("the words for the owner, proposed")
  func copy() {
    #expect(ExplainModel.workingLabel == "Working it out…")
    #expect(ExplainModel.rememberQuestion == "Remember this for next time?")
  }
}
