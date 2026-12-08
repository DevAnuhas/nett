import Foundation

// AI questions and memory, as the contract describes them (docs/ai.md §5-§7, §10): "Something
// else" becomes a proposal with an exact preview, Answer raises its version, Confirm writes it
// (refused when it moved on or a follow-up is pending, idempotent once done), Undo takes it back
// (idempotent), Remember saves its offer once, and memory facts are listed, edited and deleted.
// No model: the mock's proposal is a deterministic 50/50 split of the payment with the first
// person, enough for previews and the screens' tests.

/// How the mock's Explain answers, for previews and the screens' tests.
public enum MockExplainScript: Sendable {
  /// A follow-up first ("owes or gift"); its Answer gives the confirmable split, one version on.
  case followUpFirst
  /// Nothing usable came out of the words: not understood, no follow-up, no preview.
  case notUnderstood
}

/// One proposal the mock keeps, as the server keeps `nett.ai_proposals`.
struct MockProposal: Sendable {
  enum Status: Sendable {
    case open, confirmed, undone
  }

  /// Worked out from the person's words, or a remembered split matched to the question (docs/ai.md
  /// §6, §7): a new Explain replaces only the question's open Explain proposal.
  enum Kind: Sendable {
    case explain, memory
  }

  var question: MockQuestion
  var transactionId: String
  var status: Status
  var result: ExplainResult
  var confirmed: ConfirmResult?
  var factId: String?
  var kind: Kind
}

extension MockState {
  /// What each reason says (the server's draft words, packages/server/src/errors.ts).
  static func aiUnavailableMessage(_ reason: AIUnavailableReason) -> String {
    switch reason {
    case .off: "AI is off, so Nett can’t work this out from your words. Choose an answer instead."
    case .outage: "Nett couldn’t reach its AI just now. Choose an answer instead, or try again later."
    case .timeout: "Working it out took too long. Choose an answer instead, or try again."
    case .cap, .unknown: "AI isn’t available right now. Choose an answer instead."
    }
  }

  static let expiredMessage = "This expired. Explain it again."

  /// The person's words, 1-1,000 characters after trimming.
  private static func words(_ input: String) throws(APIError) -> String {
    let text = input.trimmingCharacters(in: .whitespacesAndNewlines)
    guard (1...1_000).contains(text.utf16.count) else {
      throw .invalidInput("Write what happened, in up to 1,000 characters.")
    }
    return text
  }

  private func requireAI() throws(APIError) {
    if let reason = aiUnavailable { throw .aiUnavailable(reason: reason, message: Self.aiUnavailableMessage(reason)) }
  }

  /// `POST /v1/questions/:id/explain`. A new Explain replaces the question's open proposal.
  mutating func explainQuestion(id: String, _ input: ExplainInput) throws(APIError) -> ExplainResult {
    let text = try Self.words(input.text)
    guard let question = questions.first(where: { $0.card.id == id }) else {
      throw .notFound("This question is no longer open.")
    }
    guard let payment = question.card.transaction else {
      throw .invalidInput("Only a question about one payment can be explained.")
    }
    try requireAI()
    // Only the open Explain proposal is replaced; a remembered split stays while the question is open.
    proposals = proposals.filter { _, stored in
      !(stored.question.card.id == id && stored.status == .open && stored.kind == .explain)
    }
    let proposalId = nextId("e")
    var result = proposal(for: payment, id: proposalId, version: 1, words: text)
    switch explainScript {
    case nil: break
    case .notUnderstood:
      result = ExplainResult(proposalId: proposalId, version: 1, preview: [], understood: false, followUp: nil, remember: nil)
    case .followUpFirst:
      let name = people.first?.name ?? "they"
      result.followUp = FollowUp(question: "Does \(name) owe you their share, or was it a gift?", kind: .owesOrGift)
    }
    proposals[proposalId] = MockProposal(
      question: question, transactionId: payment.id, status: .open, result: result, confirmed: nil, factId: nil,
      kind: .explain)
    return result
  }

  /// `POST /v1/proposals/:id/answer`: the same proposal, one version on, the follow-up answered.
  mutating func answerProposal(id: String, _ input: AnswerProposalInput) throws(APIError) -> ExplainResult {
    let text = try Self.words(input.text)
    guard var stored = proposals[id] else { throw .notFound(Self.expiredMessage) }
    guard stored.status == .open else {
      throw stored.status == .confirmed
        ? .proposalRefused(.confirmed, message: "This is already confirmed.")
        : .proposalRefused(.undone, message: "This was undone. Explain it again.")
    }
    if let version = input.version, version != stored.result.version {
      throw .proposalRefused(.movedOn, message: "This changed since you saw it. Look at it again before you confirm.")
    }
    try requireAI()
    guard let payment = stored.question.card.transaction else { throw .notFound(Self.expiredMessage) }
    var result = proposal(for: payment, id: id, version: stored.result.version + 1, words: text)
    result.followUp = nil
    stored.result = result
    proposals[id] = stored
    return result
  }

  /// `POST /v1/proposals/:id/confirm { version }`.
  mutating func confirmProposal(id: String, version: Int) throws(APIError) -> ConfirmResult {
    guard var stored = proposals[id] else { throw .notFound(Self.expiredMessage) }
    switch stored.status {
    case .confirmed:
      if let done = stored.confirmed { return done }
    case .undone:
      throw .proposalRefused(.undone, message: "This was undone. Explain it again.")
    case .open:
      break
    }
    guard stored.result.version == version else {
      throw .proposalRefused(.movedOn, message: "This changed since you saw it. Check the new preview.")
    }
    guard stored.result.followUp == nil else {
      throw .proposalRefused(.followUpPending, message: "Answer the question first.")
    }
    guard stored.result.isConfirmable else { throw .invalidInput("There’s nothing to confirm.") }
    let questionId = stored.question.card.id
    questions.removeAll { $0.card.id == questionId }
    proposals = proposals.filter { $0.key == id || $0.value.question.card.id != questionId || $0.value.status != .open }
    let result = ConfirmResult(
      proposalId: id, created: [], changed: [.init(kind: "payment", transactionId: stored.transactionId)],
      undo: .init(proposalId: id, version: version))
    stored.status = .confirmed
    stored.confirmed = result
    proposals[id] = stored
    return result
  }

  /// `POST /v1/proposals/:id/undo { version }`: the confirmed version. A second Undo changes nothing.
  mutating func undoProposal(id: String, version: Int) throws(APIError) -> UndoProposalResult {
    guard var stored = proposals[id] else { throw .notFound(Self.expiredMessage) }
    switch stored.status {
    case .open:
      throw .proposalRefused(.notConfirmed, message: "Confirm it first.")
    case .undone:
      return UndoProposalResult(proposalId: id, undone: false, voided: [], restored: [], archivedPeople: [])
    case .confirmed:
      break
    }
    guard stored.confirmed?.undo.version == version else {
      throw .proposalRefused(.changed, message: "This changed since it was confirmed, so it can’t be undone here.")
    }
    stored.status = .undone
    proposals[id] = stored
    // The question opens again as a fresh one, as the server's Undo raises it (docs/ai.md §5.7).
    var reopened = stored.question
    reopened.card.id = nextId("q")
    reopened.card.proposal = nil
    questions.insert(reopened, at: 0)
    return UndoProposalResult(
      proposalId: id, undone: true, voided: [], restored: [stored.transactionId], archivedPeople: [])
  }

  /// `POST /v1/proposals/:id/remember`: after Confirm, once; a repeat returns the same fact.
  mutating func rememberProposal(id: String) throws(APIError) -> RememberResult {
    guard var stored = proposals[id] else { throw .notFound(Self.expiredMessage) }
    switch stored.status {
    case .open: throw .proposalRefused(.notConfirmed, message: "Confirm it first.")
    case .undone: throw .proposalRefused(.undone, message: "This was undone.")
    case .confirmed: break
    }
    guard let offer = stored.result.remember else {
      throw .proposalRefused(.nothingToRemember, message: "There’s nothing to remember from this.")
    }
    if let factId = stored.factId {
      if let fact = memoryFacts.first(where: { $0.id == factId }) { return RememberResult(fact: fact) }
      throw .proposalRefused(.alreadyRemembered, message: "You deleted what Nett remembered from this.")
    }
    let fact = memoryFact(from: offer, proposalId: id, transactionId: stored.transactionId)
    var replaced: RememberResult.Replacement?
    if let key = fact.merchant?.key, fact.split != nil,
      let index = memoryFacts.firstIndex(where: { $0.merchant?.key == key && $0.split != nil })
    {
      let previous = memoryFacts.remove(at: index)
      replaced = .init(factId: previous.id, fact: previous.fact)
    }
    memoryFacts.insert(fact, at: 0)
    stored.factId = fact.id
    proposals[id] = stored
    return RememberResult(fact: fact, replaced: replaced)
  }

  /// `PATCH /v1/memory/:id`.
  mutating func updateMemoryFact(id: String, _ patch: MemoryFactPatch) throws(APIError) -> MemoryFact {
    guard let index = memoryFacts.firstIndex(where: { $0.id == id }) else {
      throw .notFound("That isn’t remembered any more.")
    }
    var fact = memoryFacts[index]
    if let words = patch.fact {
      let trimmed = words.trimmingCharacters(in: .whitespacesAndNewlines)
      guard (1...280).contains(trimmed.count) else { throw .invalidInput("Write the fact in up to 280 characters.") }
      fact.fact = trimmed
    }
    switch patch.split {
    case nil: break
    case .null?: fact.split = nil
    case .value(let split)?:
      guard fact.merchant != nil else { throw .invalidInput("A split needs a merchant to apply to.") }
      fact.split = try rememberedSplit(split)
    }
    fact.updatedAt = now.ISO8601Format()
    memoryFacts[index] = fact
    return fact
  }

  /// `DELETE /v1/memory/:id`: idempotent, an unknown id included.
  mutating func deleteMemoryFact(id: String) {
    memoryFacts.removeAll { $0.id == id }
  }

  // MARK: What the server raises with a question (previews and tests)

  /// The server's pre-selection on a question (docs/ai.md §3.6).
  mutating func suggest(questionId: String, provenance: QuestionProvenance, optionId: String?) throws(APIError) {
    guard let index = questions.firstIndex(where: { $0.card.id == questionId }) else {
      throw .notFound("This question is no longer open.")
    }
    questions[index].card.provenance = provenance
    questions[index].card.preselectedOptionId = optionId
  }

  /// A remembered split matched to a question, as the server makes one when the question is raised or
  /// a fact is saved (docs/ai.md §7): a fact in memory and an open proposal on the card.
  /// `version`: the proposal's revision (tests use one above 1, so Confirm must send what it shows).
  mutating func rememberSplit(forQuestion id: String, version: Int = 1) throws(APIError) -> RememberedSplitProposal {
    guard let index = questions.firstIndex(where: { $0.card.id == id }), let payment = questions[index].card.transaction
    else { throw .notFound("This question is no longer open.") }
    let proposalId = nextId("e")
    var result = proposal(for: payment, id: proposalId, version: version, words: "")
    guard let offer = result.remember else { throw .invalidInput("There’s no one to split this with.") }
    let fact = memoryFact(from: offer, proposalId: proposalId, transactionId: payment.id)
    memoryFacts.insert(fact, at: 0)
    result.remember = nil
    let remembered = RememberedSplitProposal(
      proposalId: proposalId, version: result.version, preview: result.preview, factId: fact.id, fact: fact.fact)
    questions[index].card.proposal = remembered
    proposals[proposalId] = MockProposal(
      question: questions[index], transactionId: payment.id, status: .open, result: result, confirmed: nil,
      factId: fact.id, kind: .memory)
    return remembered
  }

  // MARK: Building the mock's answers

  /// The payment split 50/50 between the owner's first spending category and the first person, who
  /// owes their share; with nobody to share with, a follow-up asks who.
  private func proposal(for payment: TransactionListItem, id: String, version: Int, words: String) -> ExplainResult {
    let magnitude = payment.amount.minor < 0 ? -payment.amount.minor : payment.amount.minor
    let currency = payment.amount.currency
    guard let category = categories.first(where: { $0.systemRole == nil }), let person = people.first else {
      return ExplainResult(
        proposalId: id, version: version, preview: [], understood: false,
        followUp: FollowUp(question: "Who did you share this with?", kind: .newPerson), remember: nil)
    }
    let mine = magnitude / 2
    let theirs = magnitude - mine
    let who = ProposalPerson.existing(personId: person.personId, name: person.name)
    let draft = PaymentDraft(
      transactionId: payment.id, date: payment.purchaseDate, description: payment.description, total: payment.amount,
      myShare: MyShare(categoryId: category.id, categoryName: category.name, amount: Money(minor: mine, currency: currency)),
      shares: [PaymentShare(person: who, amount: Money(minor: theirs, currency: currency), relation: .owes)])
    let offer = RememberOffer(
      fact: "\(payment.description) is split equally with \(person.name).",
      merchant: MerchantIdentity(key: payment.description.uppercased(), label: payment.description), people: [who],
      split: .init(
        category: NamedCategory(id: category.id, name: category.name), myWeight: 1,
        shares: [.init(person: who, weight: 1)]))
    return ExplainResult(
      proposalId: id, version: version,
      preview: [.payment(draft), .personBalance(person: who, change: Money(minor: theirs, currency: currency))],
      understood: true, followUp: nil, remember: offer)
  }

  private mutating func memoryFact(from offer: RememberOffer, proposalId: String, transactionId: String) -> MemoryFact {
    let people = offer.people.compactMap { person -> MemoryFact.Person? in
      guard case .existing(let personId, let name) = person else { return nil }
      return MemoryFact.Person(personId: personId, name: name)
    }
    let split = offer.split.map { offered in
      RememberedSplit(
        category: offered.category, myWeight: offered.myWeight,
        shares: offered.shares.compactMap { share in
          guard case .existing(let personId, let name) = share.person else { return nil }
          return RememberedSplit.Share(personId: personId, name: name, weight: share.weight)
        })
    }
    let at = now.ISO8601Format()
    let date = transactions.first { $0.id == transactionId }?.purchaseDate ?? String(at.prefix(10))
    return MemoryFact(
      id: nextId("f"), fact: offer.fact, originalWords: offer.fact, merchant: offer.merchant, people: people,
      split: split, source: .init(transactionId: transactionId, proposalId: proposalId, date: date), createdAt: at,
      updatedAt: at)
  }

  /// A split as an edit sends it, named from the person's lists; refused as the server refuses it.
  private func rememberedSplit(_ split: Split) throws(APIError) -> RememberedSplit {
    guard let category = categories.first(where: { $0.id == split.categoryId }) else {
      throw .invalidInput("Choose one of your categories.")
    }
    let weights = [split.myWeight] + split.shares.map(\.weight)
    guard weights.allSatisfy({ $0 >= 0 }), weights.contains(where: { $0 > 0 }) else {
      throw .invalidInput("Give at least one share a weight above zero.")
    }
    var shares: [RememberedSplit.Share] = []
    for share in split.shares {
      guard let person = people.first(where: { $0.personId == share.personId }) else {
        throw .invalidInput("Choose a person in your list.")
      }
      shares.append(.init(personId: person.personId, name: person.name, weight: share.weight))
    }
    return RememberedSplit(category: NamedCategory(id: category.id, name: category.name), myWeight: split.myWeight, shares: shares)
  }
}
