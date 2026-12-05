import Foundation
import Testing

@testable import NettKit

/// The AI shapes (docs/ai.md, packages/server/src/contracts-ai.ts) against synthetic JSON in the
/// contract's shapes: the acceptance example, the five enums that may grow (§10.3), a null
/// `myShare`, and what the edits send. The app API's own fixtures replace these with phase B.
@Suite("Models: AI questions and memory")
struct AIModelsTests {
  static func sample<T: Decodable>(_ type: T.Type, _ key: String) throws -> T {
    try JSONDecoder.nett.decode(T.self, from: ModelFixture.member(key, of: "ai-samples"))
  }

  @Test("the acceptance example decodes line by line, can be confirmed, and round-trips unchanged")
  func acceptanceExample() throws {
    let result = try ModelFixture.decode(ExplainResult.self, "ai-explain-result")
    #expect(result.version == 2 && result.understood && result.followUp == nil)
    #expect(result.preview.count == 8)
    guard case .newPerson(let key, let name) = result.preview[0] else {
      Issue.record("\(result.preview[0])")
      return
    }
    #expect(key == "new:1" && name == "Nimal")
    guard case .payment(let payment) = result.preview[1] else {
      Issue.record("\(result.preview[1])")
      return
    }
    #expect(payment.total == Money(minor: -400_000, currency: "LKR"))
    #expect(payment.myShare?.categoryName == "Subscriptions")
    #expect(payment.shares.map(\.relation) == [.alreadyPaid, .alreadyPaid, .alreadyPaid])
    #expect(payment.shares.last?.person == .new(key: "new:1", name: "Nimal"))
    guard case .cash(let cash) = result.preview[4] else {
      Issue.record("\(result.preview[4])")
      return
    }
    #expect(cash.direction == .theyPaidMe && cash.accountName == "Cash")
    #expect(result.remember?.split?.shares.map(\.weight) == [1, 1, 1])
    #expect(result.isConfirmable)
    let again = try ModelFixture.roundTrip(result)
    #expect(again == result)
    let original = try ModelFixture.json(String(decoding: try ModelFixture.data("ai-explain-result"), as: UTF8.self))
    #expect(
      ModelFixture.isEqualJSON(ModelFixture.withoutNulls(original), ModelFixture.withoutNulls(try ModelFixture.encoded(result))),
      "encodes back to the server's JSON (a null left out is the same as null)")
  }

  @Test("a draft kind this build does not know is kept as it came, and blocks Confirm")
  func unknownDraft() throws {
    let result = try Self.sample(ExplainResult.self, "unknownDraft")
    guard case .unknown(let kind, _) = try #require(result.preview.first) else {
      Issue.record("decoded as known")
      return
    }
    #expect(kind == "refund")
    #expect(!result.isConfirmable)
    let written = try ModelFixture.encodedObject(result)
    let draft = try #require((written["preview"] as? [[String: Any]])?.first)
    #expect(draft["kind"] as? String == "refund" && draft["transactionId"] as? String == "t1000000-0000-4000-8000-000000000004")
  }

  @Test("an unknown follow-up kind keeps its question, and a pending follow-up blocks Confirm")
  func unknownFollowUp() throws {
    let result = try Self.sample(ExplainResult.self, "followUp")
    #expect(result.followUp?.kind == .unknown("which_person"))
    #expect(result.followUp?.kind.isKnown == false)
    #expect(result.followUp?.question == "Is this the right person?")
    #expect(!result.isConfirmable)
  }

  @Test("Confirm needs an understood answer with something to write, every line known")
  func confirmable() throws {
    let base = try ModelFixture.decode(ExplainResult.self, "ai-explain-result")
    var notUnderstood = base
    notUnderstood.understood = false
    var empty = base
    empty.preview = []
    var unknownRelation = base
    if case .payment(var payment) = base.preview[1] {
      payment.shares[0].relation = ShareRelation(rawValue: "split_later")
      unknownRelation.preview[1] = .payment(payment)
    }
    #expect(base.isConfirmable)
    #expect(!notUnderstood.isConfirmable && !empty.isConfirmable && !unknownRelation.isConfirmable)
  }

  @Test("a payment the owner paid only for others has no own share, sent as null")
  func onlyForOthers() throws {
    let draft = try Self.sample(ProposalDraft.self, "onlyForOthers")
    guard case .payment(let payment) = draft else {
      Issue.record("\(draft)")
      return
    }
    #expect(payment.myShare == nil)
    let written = try ModelFixture.encodedObject(draft)
    #expect(written.keys.contains("myShare") && written["myShare"] is NSNull)
  }

  @Test("provenance: a label in words, and an unknown one pre-selects nothing")
  func provenance() throws {
    let fields = try Self.sample([QuestionAIFields].self, "questionFields")
    #expect(fields.map(\.provenance.label) == ["Suggested", nil, nil])
    #expect(fields.map(\.preselected) == ["opt-2", nil, nil])
    #expect(QuestionProvenance.rule.label == "Your rule" && QuestionProvenance.confirmed.label == "You confirmed this before")
  }

  @Test("Confirm and Undo answers decode; Undo sends the confirmed version")
  func confirmAndUndo() throws {
    let confirm = try Self.sample(ConfirmResult.self, "confirm")
    #expect(confirm.created.map(\.kind) == ["cash", "new_person"])
    #expect(confirm.undo == .init(proposalId: "e1000000-0000-4000-8000-000000000001", version: 2))
    let undo = try Self.sample(UndoProposalResult.self, "undo")
    #expect(undo.undone && undo.voided.count == 1 && undo.archivedPeople.count == 1)
    #expect(ModelFixture.isEqualJSON(try ModelFixture.encoded(ProposalVersionInput(version: confirm.undo.version)), ["version": 2]))
  }

  @Test("memory: a split and a context-only fact; the split goes back as the rule action's split")
  func memory() throws {
    let facts = try Self.sample(MemoryFacts.self, "memory").facts
    #expect(facts.count == 2)
    #expect(facts[0].split?.input == Split(
      categoryId: "b1000000-0000-4000-8000-000000000021",
      shares: [
        PersonShare(personId: "p1000000-0000-4000-8000-000000000001", weight: 1),
        PersonShare(personId: "p1000000-0000-4000-8000-000000000002", weight: 1),
      ],
      myWeight: 1))
    #expect(facts[1].split == nil && facts[1].merchant == nil)
    #expect(facts[1].source.transactionId == nil)
  }

  @Test("weights are whole numbers: a fractional weight is a decoding error")
  func wholeWeights() throws {
    #expect(throws: DecodingError.self) { try Self.sample(RememberedSplit.self, "fractionalWeight") }
  }

  @Test("a memory edit sends only what changes, and null to clear the split")
  func memoryPatch() throws {
    #expect(ModelFixture.isEqualJSON(try ModelFixture.encoded(MemoryFactPatch(fact: "Split three ways.")), ["fact": "Split three ways."]))
    let cleared = try ModelFixture.encodedObject(MemoryFactPatch(split: .null))
    #expect(cleared.keys.sorted() == ["split"] && cleared["split"] is NSNull)
    #expect(try ModelFixture.encodedObject(MemoryFactPatch()).isEmpty)
  }

  @Test("the switch and consent: only what changes is sent; the disclosure is due until its version is agreed to")
  func consent() throws {
    #expect(ModelFixture.isEqualJSON(try ModelFixture.encoded(AISettingsPatch(aiEnabled: false)), ["aiEnabled": false]))
    let consent = try ModelFixture.encodedObject(AISettingsPatch(aiConsent: .init(version: AIDisclosure.current.version)))
    #expect((consent["aiConsent"] as? [String: String]) == ["version": AIDisclosure.current.version])
    let none = AIProfileFields(aiEnabled: true, aiConsent: nil)
    let older = AIProfileFields(aiEnabled: true, aiConsent: AIConsent(version: "2026-11-01", at: "2026-11-01T05:00:00Z"))
    let current = AIProfileFields(
      aiEnabled: true, aiConsent: AIConsent(version: AIDisclosure.current.version, at: "2026-12-05T05:00:00Z"))
    #expect(none.needsDisclosure(current: AIDisclosure.current.version))
    #expect(older.needsDisclosure(current: AIDisclosure.current.version))
    #expect(!current.needsDisclosure(current: AIDisclosure.current.version))
  }

  @Test("the profile carries the switch and consent once the app API sends them; the patch sends them only when set")
  func profileFields() throws {
    let plain = try ModelFixture.decode(ProfileView.self, "profile")
    #expect(plain.aiEnabled == nil && plain.aiConsent == nil && plain.aiFields == nil, "today's /v1/me")
    #expect(try ModelFixture.encodedObject(plain)["aiEnabled"] == nil, "nothing the server didn't send")
    let consent = AIConsent(version: AIDisclosure.current.version, at: "2026-12-05T05:00:00.000Z")
    var sent = try ModelFixture.encodedObject(plain)
    sent["aiEnabled"] = false
    sent["aiConsent"] = ["version": consent.version, "at": consent.at]
    let read = try JSONDecoder.nett.decode(ProfileView.self, from: JSONSerialization.data(withJSONObject: sent))
    #expect(read.aiFields == AIProfileFields(aiEnabled: false, aiConsent: consent))
    sent["aiConsent"] = NSNull()
    let never = try JSONDecoder.nett.decode(ProfileView.self, from: JSONSerialization.data(withJSONObject: sent))
    #expect(never.aiFields == AIProfileFields(aiEnabled: false, aiConsent: nil), "never agreed")

    let agree = try ModelFixture.encoded(ProfilePatch(aiEnabled: true, aiConsent: .init(version: "2026-12-05-draft")))
    #expect(ModelFixture.isEqualJSON(agree, ["aiEnabled": true, "aiConsent": ["version": "2026-12-05-draft"]]))
    let digest = try ModelFixture.encodedObject(ProfilePatch(digestHour: 7))
    #expect(digest["aiEnabled"] == nil && digest["aiConsent"] == nil, "a patch sends only what changes")
  }

  @Test("the refusals and the unavailable reasons the contract names, then an unknown one")
  func refusalsAndReasons() {
    #expect(ProposalConflict.known.map(\.rawValue) == [
      "moved_on", "follow_up_pending", "stale", "confirmed", "not_confirmed", "undone", "nothing_to_remember",
      "already_remembered", "statement", "bank_message", "linked", "counted_since", "changed", "already_void",
    ])
    #expect(AIUnavailableReason.known.map(\.rawValue) == ["off", "cap", "outage", "timeout"])
    #expect(AIUnavailableReason(rawValue: "quota") == .unknown("quota"))
  }
}

@Suite("AI: the disclosure")
struct AIDisclosureTests {
  @Test("says exactly what core says, version included (CI checks the fixture against core)")
  func matchesCore() throws {
    #expect(AIDisclosure.current == (try ModelFixture.decode(AIDisclosure.self, "ai-disclosure")))
  }

  @Test("is draft words until the owner approves them")
  func draft() {
    #expect(!AIDisclosure.current.approved && AIDisclosure.current.version.hasSuffix("-draft"))
  }
}
