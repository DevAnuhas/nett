import Foundation
import Testing

@testable import NettKit

/// "Use this" on a remembered split, from the sheet to the snackbar (docs/ai.md §7): its own words
/// wherever it shows (the heading, a refusal, the filed message), and a refused remembered split
/// has the screen read the list again, so the card stops offering it.
@Suite("Questions: Use this, from what Nett remembers to filed")
@MainActor
struct RememberedPathTests {
  /// The mock, an open question about one payment, its remembered split, and a sheet opened on it.
  func opened(_ api: MockNettAPI = MockNettAPI()) async throws -> (QuestionCard, RememberedSplitProposal, ExplainModel) {
    let card = try #require(try await api.reviewQueue(limit: 50).singles.first {
      $0.transaction != nil && ($0.kind == .categorize || $0.kind == .transferOrSpend)
    })
    let remembered = try await api.rememberSplit(forQuestion: card.id)
    return (card, remembered, ExplainModel(api: api, questionId: card.id, remembered: remembered))
  }

  /// The same, through `ScriptedAPI` (scripted failures).
  func opened(_ api: ScriptedAPI) async throws -> (RememberedSplitProposal, ExplainModel) {
    let (card, remembered, _) = try await opened(api.base)
    return (remembered, ExplainModel(api: api, questionId: card.id, remembered: remembered))
  }

  /// Writes `text`, asks, and waits for the answer (the mock answers at once without latency).
  func workedOut(_ model: ExplainModel, _ text: String) async -> ExplainResult? {
    model.text = text
    model.explain()
    for _ in 0..<200 where model.isWorking { await Task.yield() }
    guard case .proposal(let result) = model.phase else { return nil }
    return result
  }

  @Test("opened on a remembered split, the heading says where it came from; opened on the words, the prompt")
  func heading() async throws {
    let api = MockNettAPI()
    let (card, remembered, model) = try await opened(api)
    #expect(model.source == .memory(fact: remembered.fact))
    #expect(model.heading == ExplainModel.rememberedTitle && model.rememberedFact == remembered.fact)
    let words = ExplainModel(api: api, questionId: card.id)
    #expect(words.source == .words && words.heading == ExplainModel.prompt && words.rememberedFact == nil)
  }

  @Test("Confirm on a remembered split: the sheet and the snackbar say it was filed from what Nett remembers")
  func filedFromMemory() async throws {
    let api = MockNettAPI()
    let (card, _, model) = try await opened(api)
    let questions = QuestionsModel(api: api)
    await questions.load()
    let confirmed = try #require(await model.confirm())
    #expect(model.source == .memory(fact: try #require(model.rememberedFact)), "still the remembered split, filed")
    #expect(model.source.filedMessage == ExplainModel.rememberedFiledMessage)
    let feedback = await questions.filedFromWords(card, confirmed: confirmed, source: model.source)
    #expect(feedback.message == ExplainModel.rememberedFiledMessage)
    #expect(model.close() == .filed(confirmed))
  }

  @Test("filed from words says so, never 'what Nett remembers'")
  func filedFromWords() {
    #expect(ExplainModel.Source.words.filedMessage == ExplainModel.filedMessage)
    #expect(ExplainModel.Source.memory(fact: "x").filedMessage == ExplainModel.rememberedFiledMessage)
  }

  @Test("a remembered split that moved on: no 'work it out again' over an empty box, and closing reads the list again")
  func movedOn() async throws {
    let api = MockNettAPI()
    let (_, remembered, model) = try await opened(api)
    _ = try await api.answerProposal(id: remembered.proposalId, AnswerProposalInput(text: "Answered on another device"))
    #expect(await model.confirm() == nil)
    #expect(model.phase == .writing && model.notice == ExplainModel.rememberedMovedOn)
    #expect(model.source == .words && model.heading == ExplainModel.prompt, "now it's the person's words")
    #expect(model.isOutOfDate && model.closesByButtonOnly && !model.holdsSheet, "a swipe can't skip the reload")
    #expect(model.close() == .outOfDate)
  }

  @Test(
    "a remembered split gone stale, undone or no longer there: closing reads the list again",
    arguments: [
      APIError.proposalRefused(.stale, message: "The payment changed. Explain it again."),
      .notFound("This question is no longer open."),
      .proposalRefused(.undone, message: "This was undone. Explain it again."),
    ])
  func refused(_ failure: APIError) async throws {
    let api = ScriptedAPI()
    let (_, model) = try await opened(api)
    await api.fail("confirmProposal", with: failure)
    #expect(await model.confirm() == nil)
    #expect(model.phase == .writing && model.notice == failure.userMessage)
    #expect(model.isOutOfDate && model.closesByButtonOnly && !model.holdsSheet, "the lists still work")
    #expect(model.close() == .outOfDate)
  }

  @Test("a remembered split refused for a reason that changes nothing stays, and closing reads nothing again")
  func refusedNothingChanged() async throws {
    let api = ScriptedAPI()
    let (_, model) = try await opened(api)
    await api.fail("confirmProposal", with: APIError.rateLimited(retryAfter: 30))
    #expect(await model.confirm() == nil)
    #expect(model.rememberedFact != nil, "still the remembered split's preview")
    #expect(!model.isOutOfDate && !model.closesByButtonOnly, "a swipe may close it")
    #expect(model.close() == .nothing)
  }

  @Test("a preview from words that moved on closes with nothing to read again")
  func wordsMovedOn() async throws {
    let api = MockNettAPI()
    let (card, _, _) = try await opened(api)
    let model = ExplainModel(api: api, questionId: card.id)
    let result = try #require(await workedOut(model, "Split it with Ama"))
    _ = try await api.answerProposal(id: result.proposalId, AnswerProposalInput(text: "Answered on another device"))
    #expect(await model.confirm() == nil)
    #expect(model.notice == ExplainModel.movedOn && !model.closesByButtonOnly && model.close() == .nothing)
  }

  @Test("opened from memory, rewritten, then the words' preview moved on: the words' notice, nothing to read again")
  func rewriteThenWordsMovedOn() async throws {
    let api = MockNettAPI()
    let (_, _, model) = try await opened(api)
    model.rewrite()
    let result = try #require(await workedOut(model, "Split it with Ama"))
    _ = try await api.answerProposal(id: result.proposalId, AnswerProposalInput(text: "Answered on another device"))
    #expect(await model.confirm() == nil)
    #expect(model.notice == ExplainModel.movedOn, "the preview came from words, so its words apply")
    #expect(!model.isOutOfDate && !model.closesByButtonOnly)
    #expect(model.close() == .nothing)
  }

  @Test("a lost answer on a remembered split keeps its heading; refused on Confirm again, closing reads the list")
  func lostThenRefused() async throws {
    let api = ScriptedAPI()
    let (remembered, model) = try await opened(api)
    await api.fail("confirmProposal", with: APIError.offline)
    #expect(await model.confirm() == nil)
    #expect(model.isUnconfirmed && model.holdsSheet)
    #expect(model.heading == ExplainModel.rememberedTitle && model.source == .memory(fact: remembered.fact))
    let stale = APIError.proposalRefused(.stale, message: "The payment changed. Explain it again.")
    await api.fail("confirmProposal", with: stale)
    #expect(await model.confirm() == nil)
    #expect(model.phase == .writing && model.notice == stale.userMessage)
    #expect(model.isOutOfDate && model.closesByButtonOnly)
    #expect(model.close() == .outOfDate)
  }

  @Test("the sheet can't be swiped away while it holds an outcome or is out of date (a swipe skips close())")
  func sheetWiring() throws {
    let source = try #require(
      try SwiftSource.files(in: ["Nett"]).first { $0.path == "Nett/Features/Questions/SomethingElseSheet.swift" })
    #expect(source.matches(#"\.interactiveDismissDisabled\(explain\?\.closesByButtonOnly == true\)"#).count == 1)
    #expect(source.matches(#"\.interactiveDismissDisabled\(explain\?\.holdsSheet"#).isEmpty)
  }

  @Test("after a refused remembered split, filing from the words still hands the filing back")
  func refusedThenFiledFromWords() async throws {
    let api = MockNettAPI()
    let (_, remembered, model) = try await opened(api)
    _ = try await api.answerProposal(id: remembered.proposalId, AnswerProposalInput(text: "Answered on another device"))
    #expect(await model.confirm() == nil)
    _ = try #require(await workedOut(model, "Split it with Ama"))
    let confirmed = try #require(await model.confirm())
    #expect(model.source == .words && model.source.filedMessage == ExplainModel.filedMessage)
    #expect(model.close() == .filed(confirmed))
  }
}
