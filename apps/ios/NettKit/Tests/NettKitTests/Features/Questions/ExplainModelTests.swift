import Foundation
import Testing

@testable import NettKit

/// "Something else" in the person's words, on the mock (docs/ai.md §5).
@Suite("Questions: Something else in your own words")
@MainActor
struct ExplainModelTests {
  /// An open question about one payment on `api`.
  func paymentQuestion(_ api: any NettAPI) async throws -> String {
    try #require(try await api.reviewQueue(limit: 50).singles.first { $0.transaction != nil }).id
  }

  /// A model on an open question about one payment, and the mock under it.
  func model(latency: Duration = .zero) async throws -> (ExplainModel, MockNettAPI, String) {
    let api = MockNettAPI(latency: latency)
    let id = try await paymentQuestion(api)
    return (ExplainModel(api: api, questionId: id), api, id)
  }

  /// Waits until the model has stopped working (the mock answers at once without latency).
  func settle(_ model: ExplainModel) async {
    for _ in 0..<200 where model.isWorking { await Task.yield() }
  }

  /// Explains `text` and waits for the answer.
  func explained(_ model: ExplainModel, _ text: String = "Split it") async -> ExplainResult? {
    model.text = text
    model.explain()
    await settle(model)
    guard case .proposal(let result) = model.phase else { return nil }
    return result
  }

  // MARK: Words and the happy path

  @Test("the words: trimmed, 1-1,000 characters; over the limit says why; nothing is asked before")
  func words() async throws {
    let (model, api, _) = try await model()
    #expect(!model.canExplain)
    model.text = "   "
    #expect(!model.canExplain && !model.isTooLong)
    model.text = String(repeating: "a", count: 1_001)
    #expect(!model.canExplain && model.isTooLong)
    model.text = String(repeating: "🟢", count: 501)
    #expect(!model.canExplain && model.isTooLong)
    model.text = String(repeating: "🟢", count: 500)
    #expect(model.canExplain && !model.isTooLong)
    model.text = "  Split it with my friend  "
    #expect(model.canExplain && ExplainModel.words(model.text) == "Split it with my friend")
    #expect(!(await api.calls.contains("explainQuestion")))
  }

  @Test("Work it out, then the exact preview, then Confirm writes it; the sheet holds once written")
  func explainThenConfirm() async throws {
    let (model, api, questionId) = try await model()
    let result = try #require(await explained(model, "Split it with my friend"))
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

  @Test("the result is handed back once, however the sheet closes")
  func handBackOnce() async throws {
    let (model, _, _) = try await model()
    _ = await explained(model)
    #expect(model.handBack() == nil, "nothing written yet")
    let confirmed = try #require(await model.confirm())
    #expect(model.handBack() == confirmed)
    #expect(model.handBack() == nil, "a second close hands nothing back")
  }

  @Test("closing hands back what happened: nothing, maybe filed after a lost answer, or the filing once")
  func closing() async throws {
    let api = ScriptedAPI()
    let model = ExplainModel(api: api, questionId: try await paymentQuestion(api))
    #expect(model.close() == .nothing)
    _ = await explained(model)
    #expect(model.close() == .nothing, "a preview wrote nothing")
    await api.fail("confirmProposal", with: APIError.offline)
    _ = await model.confirm()
    #expect(model.close() == .maybeFiled)
    let confirmed = try #require(await model.confirm())
    #expect(model.close() == .filed(confirmed))
    #expect(model.close() == .nothing, "handed back once")
  }

  // MARK: Follow-ups

  @Test("a stale Answer keeps both drafts and leaves the outdated follow-up")
  func staleAnswer() async throws {
    let (model, api, _) = try await model()
    await api.scriptExplain(.followUpFirst)
    let first = try #require(await explained(model, "Split the hosting bill"))
    _ = try await api.answerProposal(
      id: first.proposalId, AnswerProposalInput(text: "Answered elsewhere", version: first.version))

    model.answerText = "They owe me their share"
    model.answer()
    await settle(model)

    #expect(model.phase == .writing)
    #expect(model.notice == ExplainModel.movedOn)
    #expect(model.text == "Split the hosting bill\n\nThey owe me their share")
    #expect(model.answerText == "They owe me their share")
    #expect(model.canExplain && !model.canAnswer && !model.canConfirm)
    await #expect(throws: APIError.proposalRefused(.movedOn, message: "This changed since you saw it. Look at it again before you confirm.")) {
      try await api.answerProposal(
        id: first.proposalId, AnswerProposalInput(text: "Still outdated", version: first.version))
    }
  }

  @Test("a follow-up blocks Confirm; Answer gives version 2, and Confirm sends 2")
  func followUpThenConfirm() async throws {
    let (model, api, _) = try await model()
    await api.scriptExplain(.followUpFirst)
    let first = try #require(await explained(model))
    #expect(first.version == 1 && first.followUp?.kind == .owesOrGift)
    #expect(!model.canConfirm && !model.canAnswer)
    model.answerText = "They owe me"
    #expect(model.canAnswer)
    model.answer()
    await settle(model)
    guard case .proposal(let second) = model.phase else {
      Issue.record("\(model.phase)")
      return
    }
    #expect(second.version == 2 && second.followUp == nil && model.canConfirm)
    #expect(model.answerText.isEmpty, "the reply was used")
    let confirmed = try #require(await model.confirm(), "the mock refuses any version but the current one")
    #expect(confirmed.undo.version == 2)
  }

  @Test("a failed Answer goes back to the follow-up, keeping the reply")
  func failedAnswerKeepsReply() async throws {
    let mock = MockNettAPI()
    await mock.scriptExplain(.followUpFirst)
    let api = ScriptedAPI(base: mock)
    let model = ExplainModel(api: api, questionId: try await paymentQuestion(api))
    let first = try #require(await explained(model))
    await api.fail("answerProposal", with: APIError.offline)
    model.answerText = "They owe me"
    model.answer()
    await settle(model)
    #expect(model.phase == .proposal(first) && model.answerText == "They owe me")
    #expect(model.notice == APIError.offline.userMessage)
  }

  @Test("words Nett couldn't use: back to them, with the notice")
  func notUnderstood() async throws {
    let (model, api, _) = try await model()
    await api.scriptExplain(.notUnderstood)
    #expect(await explained(model) == nil)
    #expect(model.phase == .writing && model.text == "Split it" && model.notice == ExplainModel.notUnderstood)
  }

  // MARK: Cancel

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
    let model = ExplainModel(api: api, questionId: try await paymentQuestion(api))
    await api.hold(.explain)
    model.text = "Split it"
    model.explain()
    await api.arrived(.explain)
    model.cancel()
    await api.release(.explain)
    for _ in 0..<200 { await Task.yield() }
    #expect(model.phase == .writing && model.notice == nil, "the late proposal never shows")
  }

  @Test("Cancel, Work it out again, then the old answer arrives: only the new one lands")
  func oldAnswerAfterAskingAgain() async throws {
    let api = GatedAPI()
    let model = ExplainModel(api: api, questionId: try await paymentQuestion(api))
    await api.hold(.explain)
    await api.hold(.explain)
    model.text = "Split it"
    model.explain()
    await api.arrived(.explain)
    model.cancel()
    model.text = "Split it three ways"
    model.explain()
    await api.arrived(.explain, count: 2)
    await api.release(.explain)
    for _ in 0..<200 { await Task.yield() }
    #expect(model.isWorking, "the first, cancelled answer is not the one awaited")
    await api.release(.explain)
    await settle(model)
    guard case .proposal = model.phase else {
      Issue.record("\(model.phase)")
      return
    }
  }

  // MARK: Confirm's failures

  @Test("the sheet holds WHILE Confirm runs")
  func holdsWhileConfirming() async throws {
    let api = GatedAPI()
    let model = ExplainModel(api: api, questionId: try await paymentQuestion(api))
    _ = await explained(model)
    await api.hold(.confirm)
    let confirming = Task { await model.confirm() }
    await api.arrived(.confirm)
    #expect(model.isConfirming && model.holdsSheet && !model.canConfirm, "no double tap, no closing")
    await api.release(.confirm)
    #expect(await confirming.value != nil)
  }

  @Test(
    "a lost answer is 'couldn't confirm': the sheet holds, and Confirm again files it once",
    arguments: [APIError.offline, .server("HTTP 502"), .serviceUnavailable, .decoding("undo")])
  func lostAnswer(_ failure: APIError) async throws {
    let api = ScriptedAPI()
    let model = ExplainModel(api: api, questionId: try await paymentQuestion(api))
    let result = try #require(await explained(model))
    await api.fail("confirmProposal", with: failure)
    #expect(await model.confirm() == nil)
    #expect(model.phase == .unconfirmed(result) && model.holdsSheet && model.canConfirm)
    #expect(model.notice == ExplainModel.couldNotConfirm && model.handBack() == nil)
    let confirmed = try #require(await model.confirm())
    #expect(confirmed.undo.version == result.version && model.handBack() == confirmed)
  }

  @Test(
    "a preview that went stale, expired or was undone goes back to the words with the server's words",
    arguments: [
      APIError.proposalRefused(.stale, message: "The payment changed. Explain it again."),
      .notFound("This expired. Explain it again."),
      .proposalRefused(.undone, message: "This was undone. Explain it again."),
    ])
  func staleOrExpired(_ failure: APIError) async throws {
    let api = ScriptedAPI()
    let model = ExplainModel(api: api, questionId: try await paymentQuestion(api))
    _ = await explained(model)
    await api.fail("confirmProposal", with: failure)
    #expect(await model.confirm() == nil)
    #expect(model.phase == .writing && model.notice == failure.userMessage && !model.holdsSheet)
  }

  @Test("a preview that moved on goes back to the words with its notice")
  func movedOn() async throws {
    let (model, api, _) = try await model()
    let result = try #require(await explained(model))
    _ = try await api.answerProposal(id: result.proposalId, AnswerProposalInput(text: "Answered on another device"))
    #expect(await model.confirm() == nil)
    #expect(model.phase == .writing && model.notice == ExplainModel.movedOn)
  }

  @Test("a refused Confirm (nothing changed) stays on the preview with the reason")
  func refusedConfirm() async throws {
    let api = ScriptedAPI()
    let model = ExplainModel(api: api, questionId: try await paymentQuestion(api))
    let result = try #require(await explained(model))
    let limit = APIError.rateLimited(retryAfter: 20, message: "Too many requests. Try again in 20 seconds.")
    await api.fail("confirmProposal", with: limit)
    #expect(await model.confirm() == nil)
    #expect(model.phase == .proposal(result) && model.notice == limit.userMessage && !model.holdsSheet)
  }

  @Test("Confirm again refused before it ran, after a lost answer: still 'couldn't confirm', the sheet held")
  func refusedRetryAfterLostAnswer() async throws {
    let mock = MockNettAPI()
    let api = ScriptedAPI(base: mock)
    let model = ExplainModel(api: api, questionId: try await paymentQuestion(api))
    let result = try #require(await explained(model))
    // The first Confirm reached the server and wrote it; only its answer was lost on the way back.
    _ = try await mock.confirmProposal(id: result.proposalId, version: result.version)
    await api.fail("confirmProposal", with: APIError.offline)
    #expect(await model.confirm() == nil)
    #expect(model.phase == .unconfirmed(result))
    // Confirm again meets the per-minute write limit, which refuses before the use-case runs.
    let limit = APIError.rateLimited(retryAfter: 20, message: "Too many requests. Try again in 20 seconds.")
    await api.fail("confirmProposal", with: limit)
    #expect(await model.confirm() == nil)
    #expect(
      model.phase == .unconfirmed(result) && model.holdsSheet,
      "it may still have been filed: the lists and Void stay off, and closing reads the list again")
  }

  @Test("with AI off the words stay, and the notice says why")
  func aiOff() async throws {
    let (model, api, _) = try await model()
    await api.setAIUnavailable(.off)
    #expect(await explained(model) == nil)
    #expect(model.phase == .writing && model.text == "Split it")
    #expect(model.notice == MockState.aiUnavailableMessage(.off))
  }

  // MARK: Remember

  @Test("Remember saves the offer once, and leaves the confirmed step")
  func remember() async throws {
    let (model, api, _) = try await model()
    _ = await explained(model)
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

  @Test("a refused Remember keeps the offer with the reason, and Not now still closes")
  func failedRemember() async throws {
    let api = ScriptedAPI()
    let model = ExplainModel(api: api, questionId: try await paymentQuestion(api))
    _ = await explained(model)
    _ = await model.confirm()
    await api.fail("rememberProposal", with: APIError.server("HTTP 500"))
    await model.remember()
    guard case .confirmed(_, let offer) = model.phase else {
      Issue.record("\(model.phase)")
      return
    }
    #expect(offer != nil && model.notice == APIError.server("HTTP 500").userMessage)
    model.declineRemember()
    guard case .confirmed(_, nil) = model.phase else {
      Issue.record("\(model.phase)")
      return
    }
  }

  @Test("Not now leaves the confirmed step with nothing remembered")
  func notNow() async throws {
    let (model, api, _) = try await model()
    _ = await explained(model)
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
    #expect(ExplainModel.couldNotConfirm.contains("won’t be filed twice"))
  }
}
