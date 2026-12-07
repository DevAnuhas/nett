import Foundation
import Testing

@testable import NettKit

/// The mock's AI flow, as the contract describes it (docs/ai.md §5-§7): what previews and the
/// screens' tests will drive before the server's routes exist.
@Suite("Mock: AI questions and memory")
struct MockAITests {
  /// The mock and an open question about one payment, with that payment's amount.
  func paymentQuestion() async throws -> (MockNettAPI, String, Money) {
    let api = MockNettAPI()
    let queue = try await api.reviewQueue(limit: 50)
    let card = try #require(queue.singles.first { $0.transaction != nil })
    return (api, card.id, try #require(card.transaction).amount)
  }

  @Test("Explain gives an exact preview: the owner's share and the person's add up to the payment")
  func explain() async throws {
    let (api, questionId, amount) = try await paymentQuestion()
    let result = try await api.explainQuestion(id: questionId, ExplainInput(text: "Split it with my friend"))
    #expect(result.version == 1 && result.understood && result.isConfirmable)
    guard case .payment(let draft) = try #require(result.preview.first) else {
      Issue.record("no payment draft")
      return
    }
    #expect(draft.total == amount)
    let parts = (draft.myShare?.amount.minor ?? 0) + draft.shares.map(\.amount.minor).reduce(0, +)
    #expect(parts == (amount.minor < 0 ? -amount.minor : amount.minor), "exact, to the cent")
    #expect(result.remember?.split?.myWeight == 1)
  }

  @Test("Answer keeps the proposal and raises its version; Confirm on the old version is refused as moved on")
  func answerThenStaleConfirm() async throws {
    let (api, questionId, _) = try await paymentQuestion()
    let first = try await api.explainQuestion(id: questionId, ExplainInput(text: "Split it"))
    let second = try await api.answerProposal(id: first.proposalId, AnswerProposalInput(text: "She owes her half"))
    #expect(second.proposalId == first.proposalId && second.version == 2)
    await #expect(throws: APIError.proposalRefused(.movedOn, message: "This changed since you saw it. Check the new preview.")) {
      try await api.confirmProposal(id: first.proposalId, version: 1)
    }
  }

  @Test("Confirm answers the question; confirming again returns the same result")
  func confirmIsIdempotent() async throws {
    let (api, questionId, _) = try await paymentQuestion()
    let proposal = try await api.explainQuestion(id: questionId, ExplainInput(text: "Split it"))
    let first = try await api.confirmProposal(id: proposal.proposalId, version: 1)
    #expect(!(await api.openQuestionIds().contains(questionId)))
    #expect(first.undo.version == 1)
    #expect(try await api.confirmProposal(id: proposal.proposalId, version: 1) == first)
  }

  @Test("Undo: refused before Confirm; after it a fresh question about the payment; a second Undo changes nothing")
  func undo() async throws {
    let (api, questionId, _) = try await paymentQuestion()
    let transactionId = try #require(
      try await api.reviewQueue(limit: 50).singles.first { $0.id == questionId }?.transaction?.id)
    let proposal = try await api.explainQuestion(id: questionId, ExplainInput(text: "Split it"))
    await #expect(throws: APIError.proposalRefused(.notConfirmed, message: "Confirm it first.")) {
      try await api.undoProposal(id: proposal.proposalId, version: 1)
    }
    let confirmed = try await api.confirmProposal(id: proposal.proposalId, version: 1)
    let undone = try await api.undoProposal(id: proposal.proposalId, version: confirmed.undo.version)
    #expect(undone.undone && undone.restored == [transactionId])
    let reopened = try #require(try await api.reviewQueue(limit: 50).singles.first { $0.transaction?.id == transactionId })
    #expect(reopened.id != questionId, "a fresh question, as the server raises it")
    #expect(try await api.undoProposal(id: proposal.proposalId, version: confirmed.undo.version).undone == false)
  }

  @Test("Remember: after Confirm only, once; a fact deleted since is refused as already remembered")
  func remember() async throws {
    let (api, questionId, _) = try await paymentQuestion()
    let proposal = try await api.explainQuestion(id: questionId, ExplainInput(text: "Split it"))
    await #expect(throws: APIError.proposalRefused(.notConfirmed, message: "Confirm it first.")) {
      try await api.rememberProposal(id: proposal.proposalId)
    }
    _ = try await api.confirmProposal(id: proposal.proposalId, version: 1)
    let fact = try await api.rememberProposal(id: proposal.proposalId).fact
    #expect(try await api.memory() == [fact])
    #expect(try await api.rememberProposal(id: proposal.proposalId) == RememberResult(fact: fact))
    try await api.deleteMemoryFact(id: fact.id)
    try await api.deleteMemoryFact(id: fact.id)
    #expect(try await api.memory().isEmpty, "deleting is idempotent")
    await #expect(throws: APIError.proposalRefused(.alreadyRemembered, message: "You deleted what Nett remembered from this.")) {
      try await api.rememberProposal(id: proposal.proposalId)
    }
  }

  @Test("a memory edit changes the words, clears the split with null, and refuses a split no person has")
  func editMemory() async throws {
    let (api, questionId, _) = try await paymentQuestion()
    let proposal = try await api.explainQuestion(id: questionId, ExplainInput(text: "Split it"))
    _ = try await api.confirmProposal(id: proposal.proposalId, version: 1)
    let fact = try await api.rememberProposal(id: proposal.proposalId).fact
    let reworded = try await api.updateMemoryFact(id: fact.id, MemoryFactPatch(fact: "  Shared with my friend.  "))
    #expect(reworded.fact == "Shared with my friend." && reworded.split == fact.split)
    let cleared = try await api.updateMemoryFact(id: fact.id, MemoryFactPatch(split: .null))
    #expect(cleared.split == nil)
    let stranger = Split(
      categoryId: try #require(fact.split?.category.id), shares: [PersonShare(personId: "nobody", weight: 1)], myWeight: 1)
    await #expect(throws: APIError.invalidInput("Choose a person in your list.")) {
      try await api.updateMemoryFact(id: fact.id, MemoryFactPatch(split: .value(stranger)))
    }
  }

  @Test("a new Explain replaces only the open Explain proposal: a remembered split stays open to confirm")
  func explainKeepsRemembered() async throws {
    let (api, questionId, _) = try await paymentQuestion()
    let remembered = try await api.rememberSplit(forQuestion: questionId)
    let first = try await api.explainQuestion(id: questionId, ExplainInput(text: "Split it"))
    let second = try await api.explainQuestion(id: questionId, ExplainInput(text: "Split it with my friend"))
    #expect(second.proposalId != first.proposalId)
    await #expect(throws: APIError.notFound(MockState.expiredMessage), "the first Explain was replaced") {
      try await api.confirmProposal(id: first.proposalId, version: first.version)
    }
    let confirmed = try await api.confirmProposal(id: remembered.proposalId, version: remembered.version)
    #expect(confirmed.proposalId == remembered.proposalId)
  }

  @Test("the switch and consent: only the current version is recorded, with the server's time; off keeps it")
  func switchAndConsent() async throws {
    let api = MockNettAPI()
    let start = try await api.me()
    #expect(start.aiEnabled == true && start.aiConsent == nil, "on by default, never agreed")
    await #expect(throws: APIError.invalidInput("This explanation of how Nett uses AI is out of date. Show the current one, then try again.")) {
      try await api.updateMe(ProfilePatch(aiEnabled: true, aiConsent: .init(version: "2026-01-01-draft")))
    }
    #expect(try await api.me().aiFields == start.aiFields, "a refused change writes nothing")
    let agreed = try await api.updateMe(
      ProfilePatch(aiEnabled: true, aiConsent: .init(version: AIDisclosure.current.version)))
    #expect(agreed.aiConsent == AIConsent(version: AIDisclosure.current.version, at: SampleData.now.ISO8601Format()))
    let off = try await api.updateMe(ProfilePatch(aiEnabled: false))
    #expect(off.aiEnabled == false && off.aiConsent == agreed.aiConsent)
  }

  @Test("the server's verdict: only its current version counts; with no notice needed, no consent counts too")
  func consentVerdict() async throws {
    let api = MockNettAPI()
    let start = try await api.me()
    #expect(start.aiConsented == false && start.aiDisclosureVersion == AIDisclosure.current.version)
    await api.setDisclosure(existingPeopleNeedNotice: false)
    #expect(try await api.me().aiConsented == true, "people from before AI need no notice")
    await api.setDisclosure(version: "2027-01-01", existingPeopleNeedNotice: true)
    #expect(try await api.me().aiConsented == false, "with the notice needed again, no consent doesn't count")
    await #expect(throws: APIError.invalidInput("This explanation of how Nett uses AI is out of date. Show the current one, then try again.")) {
      try await api.updateMe(ProfilePatch(aiEnabled: true, aiConsent: .init(version: AIDisclosure.current.version)))
    }
    let agreed = try await api.updateMe(ProfilePatch(aiConsent: .init(version: "2027-01-01")))
    #expect(agreed.aiConsented == true && agreed.aiDisclosureVersion == "2027-01-01")
  }

  @Test("an outdated version is refused before the demo check, as the server orders them")
  func outdatedBeforeDemo() async throws {
    let api = MockNettAPI()
    await api.setDemo(true)
    await #expect(throws: APIError.invalidInput("This explanation of how Nett uses AI is out of date. Show the current one, then try again.")) {
      try await api.updateMe(ProfilePatch(aiConsent: .init(version: "2026-01-01-draft")))
    }
  }

  @Test("the demo refuses any AI change, as the server does; other settings still change")
  func demoRefusesAI() async throws {
    let api = MockNettAPI()
    await api.setDemo(true)
    for patch in [ProfilePatch(aiEnabled: false), ProfilePatch(aiConsent: .init(version: AIDisclosure.current.version))] {
      await #expect(throws: APIError.permissionDenied("AI settings are not available in the demo workspace")) {
        try await api.updateMe(patch)
      }
    }
    #expect(try await api.updateMe(ProfilePatch(digestHour: 7)).digestHour == 7)
  }

  @Test("seeded memory lists newest first, as Remember leaves it")
  func seededMemory() async throws {
    let api = MockNettAPI()
    #expect(try await api.memory().isEmpty)
    await api.seedMemory(SampleData.memoryFacts)
    #expect(try await api.memory() == SampleData.memoryFacts)
  }

  @Test("with AI off, Explain says why and the question stays open")
  func aiOff() async throws {
    let (api, questionId, _) = try await paymentQuestion()
    await api.setAIUnavailable(.off)
    await #expect(throws: APIError.aiUnavailable(reason: .off, message: MockState.aiUnavailableMessage(.off))) {
      try await api.explainQuestion(id: questionId, ExplainInput(text: "Split it"))
    }
    #expect(await api.openQuestionIds().contains(questionId))
  }

  @Test("words: empty or over 1,000 characters are refused before anything else")
  func wordLimits() async throws {
    let (api, questionId, _) = try await paymentQuestion()
    for text in ["   ", String(repeating: "a", count: 1_001)] {
      await #expect(throws: APIError.invalidInput("Write what happened, in up to 1,000 characters.")) {
        try await api.explainQuestion(id: questionId, ExplainInput(text: text))
      }
    }
  }
}
