import Foundation
import Testing

@testable import NettKit

/// A question card's AI fields (docs/ai.md §3.6, §7): where the pre-selected option came from, in
/// words, and a remembered split ready to confirm. On the mock until the server sends them.
@Suite("Questions: the pre-selection and remembered splits on a card")
@MainActor
struct QuestionCardAITests {
  /// The mock and an open single question about one payment.
  func paymentCard() async throws -> (MockNettAPI, QuestionCard) {
    let api = MockNettAPI()
    let card = try #require(try await api.reviewQueue(limit: 50).singles.first {
      $0.transaction != nil && ($0.kind == .categorize || $0.kind == .transferOrSpend) && $0.options.count > 2
    })
    return (api, card)
  }

  /// The card as the queue lists it now.
  func reread(_ api: MockNettAPI, _ id: String) async throws -> QuestionCard {
    try #require(try await api.reviewQueue(limit: 50).singles.first { $0.id == id })
  }

  @Test("a card without the fields decodes as before; with them they round-trip")
  func decoding() async throws {
    let (_, card) = try await paymentCard()
    #expect(card.provenance == nil && card.preselectedOptionId == nil && card.proposal == nil)
    let written = try ModelFixture.encodedObject(card)
    #expect(written["provenance"] == nil, "nothing the server didn't send")
    var withFields = card
    withFields.provenance = .suggested
    withFields.preselectedOptionId = card.options.last?.id
    #expect(try ModelFixture.roundTrip(withFields) == withFields)
  }

  @Test("the pre-selected option leads with its words; the best guess leads when there is none")
  func ordering() async throws {
    let (api, card) = try await paymentCard()
    let (choices, _) = QuestionChoices.singleChoices(card)
    #expect(choices.first?.id == card.bestOptionId && QuestionChoices.provenanceLabel(card) == nil)
    let other = try #require(choices.last { $0.id != card.bestOptionId })
    try await api.suggest(questionId: card.id, provenance: .suggested, optionId: other.id)
    let suggested = try await reread(api, card.id)
    #expect(QuestionChoices.singleChoices(suggested).choices.first?.id == other.id)
    #expect(QuestionChoices.firstOptionId(suggested) == other.id)
    #expect(QuestionChoices.provenanceLabel(suggested) == "Suggested")
  }

  @Test(
    "an unknown provenance or an option that isn't there pre-selects nothing",
    arguments: [(QuestionProvenance(rawValue: "from_the_future"), true), (.confirmed, false)])
  func ignored(_ provenance: QuestionProvenance, _ realOption: Bool) async throws {
    let (api, card) = try await paymentCard()
    let other = try #require(card.options.last { $0.id != card.bestOptionId })
    try await api.suggest(questionId: card.id, provenance: provenance, optionId: realOption ? other.id : "no-such-option")
    let read = try await reread(api, card.id)
    #expect(QuestionChoices.firstOptionId(read) == card.bestOptionId)
    #expect(QuestionChoices.provenanceLabel(read) == nil && read.preselectedOption == nil)
  }

  @Test("a remembered split on a payment question can be used; without one, nothing to use")
  func usable() async throws {
    let (api, card) = try await paymentCard()
    #expect(QuestionChoices.usableRemembered(card) == nil)
    let remembered = try await api.rememberSplit(forQuestion: card.id)
    let read = try await reread(api, card.id)
    #expect(QuestionChoices.usableRemembered(read) == remembered)
    #expect(PickerTarget.remembered(read).prefill == remembered)
    #expect(PickerTarget.question(read).prefill == nil, "Something else opens on the words")
    #expect(try await api.memory().first?.id == remembered.factId)
  }

  @Test("Use this: the sheet opens on the remembered preview; Confirm files it, and closing hands it back")
  func confirmRemembered() async throws {
    let (api, card) = try await paymentCard()
    let remembered = try await api.rememberSplit(forQuestion: card.id, version: 3)
    let model = ExplainModel(api: api, questionId: card.id, remembered: remembered)
    #expect(model.rememberedFact == remembered.fact && model.canConfirm)
    let confirmed = try #require(await model.confirm(), "the mock refuses any version but the one shown (3)")
    #expect(confirmed.undo.version == 3)
    #expect(model.close() == .filed(confirmed))
    #expect(!(await api.openQuestionIds().contains(card.id)))
  }

  @Test("Use this is offered only for a split that can be confirmed, on a question that can be explained")
  func notUsable() async throws {
    let (api, card) = try await paymentCard()
    let remembered = try await api.rememberSplit(forQuestion: card.id)
    var unknownLine = try await reread(api, card.id)
    unknownLine.proposal = RememberedSplitProposal(
      proposalId: remembered.proposalId, version: remembered.version,
      preview: [.unknown(kind: "refund", raw: .null)], factId: remembered.factId, fact: remembered.fact)
    #expect(QuestionChoices.usableRemembered(unknownLine) == nil, "a line this build can't show: nothing to confirm")
    var otherKind = try await reread(api, card.id)
    otherKind.kind = .cashCount
    #expect(QuestionChoices.usableRemembered(otherKind) == nil, "Something else can't open on its words")
  }

  @Test("a full swipe files the best guess, whatever the pre-selection puts first (owner rule: full swipe = best guess)")
  func swipeKeepsBestGuess() async throws {
    let (api, card) = try await paymentCard()
    let best = try #require(QuestionChoices.swipeAnswer(card), "the card's best guess is one tap")
    #expect(best.id == card.bestOptionId)
    let other = try #require(QuestionChoices.singleChoices(card).choices.last { $0.id != card.bestOptionId })
    try await api.suggest(questionId: card.id, provenance: .suggested, optionId: other.id)
    let suggested = try await reread(api, card.id)
    #expect(QuestionChoices.singleChoices(suggested).choices.first?.id == other.id, "the pre-selection leads on the card")
    #expect(QuestionChoices.swipeAnswer(suggested)?.id == card.bestOptionId, "the swipe still files the best guess")
    #expect(QuestionChoices.allowsFullSwipe(suggested) == QuestionChoices.allowsFullSwipe(card))
  }

  @Test("a pre-selection naming Something else is ignored: the best guess leads, with no words over it")
  func preselectedSomethingElse() async throws {
    let (api, card) = try await paymentCard()
    let somethingElse = try #require(QuestionChoices.split(card.options).other, "a payment question offers it")
    try await api.suggest(questionId: card.id, provenance: .suggested, optionId: somethingElse.id)
    let read = try await reread(api, card.id)
    #expect(read.preselectedOption == somethingElse, "the card carries it as the server sent it")
    #expect(QuestionChoices.preselected(read) == nil)
    #expect(QuestionChoices.firstOptionId(read) == card.bestOptionId)
    #expect(QuestionChoices.singleChoices(read).choices.first?.id == card.bestOptionId)
    #expect(QuestionChoices.provenanceLabel(read) == nil)
  }

  @Test("a remembered split with nothing to write can't be used")
  func emptyRemembered() async throws {
    let (api, card) = try await paymentCard()
    let remembered = try await api.rememberSplit(forQuestion: card.id)
    var empty = try await reread(api, card.id)
    empty.proposal = RememberedSplitProposal(
      proposalId: remembered.proposalId, version: remembered.version, preview: [], factId: remembered.factId,
      fact: remembered.fact)
    #expect(QuestionChoices.usableRemembered(empty) == nil)
  }

  @Test("the server's JSON: the fields null decode as nothing pre-selected and nothing remembered; set, as sent")
  func decodesServerJSON() async throws {
    let (api, card) = try await paymentCard()
    var nulls = try ModelFixture.encodedObject(card)
    for key in ["provenance", "preselectedOptionId", "proposal"] { nulls[key] = NSNull() }
    let plain = try JSONDecoder.nett.decode(QuestionCard.self, from: JSONSerialization.data(withJSONObject: nulls))
    #expect(plain == card)
    #expect(plain.aiFields == nil && QuestionChoices.preselected(plain) == nil && QuestionChoices.usableRemembered(plain) == nil)

    let other = try #require(QuestionChoices.singleChoices(card).choices.last { $0.id != card.bestOptionId })
    try await api.suggest(questionId: card.id, provenance: .confirmed, optionId: other.id)
    let remembered = try await api.rememberSplit(forQuestion: card.id)
    let sent = try ModelFixture.encodedObject(try await reread(api, card.id))
    #expect(sent["provenance"] as? String == "confirmed" && sent["preselectedOptionId"] as? String == other.id)
    let read = try JSONDecoder.nett.decode(QuestionCard.self, from: JSONSerialization.data(withJSONObject: sent))
    #expect(QuestionChoices.preselected(read) == other && read.proposal == remembered)
  }

  @Test("Write it another way leaves the remembered preview for the words")
  func rewrite() async throws {
    let (api, card) = try await paymentCard()
    let model = ExplainModel(api: api, questionId: card.id, remembered: try await api.rememberSplit(forQuestion: card.id))
    model.rewrite()
    #expect(model.phase == .writing && model.text.isEmpty)
  }
}
