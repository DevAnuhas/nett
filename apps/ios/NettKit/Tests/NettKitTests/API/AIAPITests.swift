import Foundation
import Testing

@testable import NettKit

/// The AI calls as `LiveNettAPI` sends them (docs/ai.md §10.1) and the two AI errors it reads
/// (§10.2). The server's routes come with phase B; these pin the client against the contract.
@Suite("API: AI questions and memory")
struct AIAPITests {
  static let id = "e1000000-0000-4000-8000-000000000001"
  static let explained = RecordingTransport.Reply.json(
    200, #"{"proposalId":"e1000000-0000-4000-8000-000000000001","version":1,"preview":[],"understood":false,"followUp":null,"remember":null}"#)

  static func body(_ request: URLRequest) -> String? {
    request.httpBody.map { String(decoding: $0, as: UTF8.self) }
  }

  @Test("Explain sends text and Answer sends the displayed version, both with a 45 s timeout")
  func explainAndAnswer() async throws {
    let explain = try await LiveNettAPIRequestTests.request(reply: Self.explained) {
      _ = try await $0.explainQuestion(id: "q1000000-0000-4000-8000-000000000001", ExplainInput(text: "Split with Ama"))
    }
    #expect(explain.httpMethod == "POST")
    #expect(APITest.apiPath(explain) == "/v1/questions/q1000000-0000-4000-8000-000000000001/explain")
    #expect(Self.body(explain) == #"{"text":"Split with Ama"}"#)
    #expect(explain.timeoutInterval == 45)
    let answer = try await LiveNettAPIRequestTests.request(reply: Self.explained) {
      _ = try await $0.answerProposal(id: Self.id, AnswerProposalInput(text: "She owes it", version: 3))
    }
    #expect(answer.httpMethod == "POST" && APITest.apiPath(answer) == "/v1/proposals/\(Self.id)/answer")
    #expect(try APITest.body(answer) == APITest.json(#"{"text":"She owes it","version":3}"#))
    #expect(answer.timeoutInterval == 45)
    #expect(LiveNettAPI.explainTimeout > 38, "above the sign-in checks, the write count and the endpoint's bound")
  }

  @Test("a versionless Answer keeps the earlier request shape")
  func legacyAnswer() async throws {
    let request = try await LiveNettAPIRequestTests.request(reply: Self.explained) {
      _ = try await $0.answerProposal(id: Self.id, AnswerProposalInput(text: "She owes it"))
    }
    #expect(Self.body(request) == #"{"text":"She owes it"}"#)
  }

  @Test("Confirm always sends the version the preview showed; Undo the confirmed one; Remember nothing")
  func confirmUndoRemember() async throws {
    let confirmed = RecordingTransport.Reply.json(
      200, #"{"proposalId":"\#(Self.id)","created":[],"changed":[],"undo":{"proposalId":"\#(Self.id)","version":3}}"#)
    let confirm = try await LiveNettAPIRequestTests.request(reply: confirmed) {
      _ = try await $0.confirmProposal(id: Self.id, version: 3)
    }
    #expect(confirm.httpMethod == "POST" && APITest.apiPath(confirm) == "/v1/proposals/\(Self.id)/confirm")
    #expect(Self.body(confirm) == #"{"version":3}"#)
    let undone = RecordingTransport.Reply.json(
      200, #"{"proposalId":"\#(Self.id)","undone":true,"voided":[],"restored":[],"archivedPeople":[]}"#)
    let undo = try await LiveNettAPIRequestTests.request(reply: undone) {
      _ = try await $0.undoProposal(id: Self.id, version: 3)
    }
    #expect(APITest.apiPath(undo) == "/v1/proposals/\(Self.id)/undo" && Self.body(undo) == #"{"version":3}"#)
    let remember = try await LiveNettAPIRequestTests.request { _ = try await $0.rememberProposal(id: Self.id) }
    #expect(remember.httpMethod == "POST" && APITest.apiPath(remember) == "/v1/proposals/\(Self.id)/remember")
    #expect(remember.httpBody == nil)
  }

  @Test("Remember decodes the saved fact and the previous split it replaced")
  func decodesReplacement() async throws {
    let (api, _) = APITest.api(answering: .json(200, #"""
      {
        "id":"f1","fact":"Sample Hosting bills are split with Ama.","originalWords":"Split Hosting with Ama",
        "merchant":null,"people":[],"split":null,"source":{"transactionId":null,"proposalId":"p1","date":"2026-11-28"},
        "createdAt":"2026-11-30T04:30:00.000Z","updatedAt":"2026-11-30T04:30:00.000Z",
        "replaced":{"factId":"previous","fact":"Sample Hosting bills are split with Kamal."}
      }
      """#))
    let saved = try await api.rememberProposal(id: Self.id)
    #expect(saved.fact.id == "f1")
    #expect(saved.fact.source.proposalId == "p1")
    #expect(saved.replaced == .init(factId: "previous", fact: "Sample Hosting bills are split with Kamal."))
  }

  @Test("memory: the list unwraps its facts; an edit sends null to clear the split; delete answers 204")
  func memory() async throws {
    let (api, transport) = APITest.api(answering: .json(200, #"{"facts":[]}"#))
    #expect(try await api.memory().isEmpty)
    #expect(try #require(transport.requests.first).httpMethod == "GET")
    #expect(APITest.apiPath(try #require(transport.requests.first)) == "/v1/memory")
    let edit = try await LiveNettAPIRequestTests.request {
      _ = try await $0.updateMemoryFact(id: "f1", MemoryFactPatch(split: .null))
    }
    #expect(edit.httpMethod == "PATCH" && APITest.apiPath(edit) == "/v1/memory/f1")
    #expect(Self.body(edit) == #"{"split":null}"#)
    let delete = try await LiveNettAPIRequestTests.request(reply: .empty(204)) { try await $0.deleteMemoryFact(id: "f1") }
    #expect(delete.httpMethod == "DELETE" && APITest.apiPath(delete) == "/v1/memory/f1")
  }

  @Test(
    "a 409 ai_unavailable carries its reason; an unknown reason is kept as it came",
    arguments: [("off", AIUnavailableReason.off), ("timeout", .timeout), ("quota", .unknown("quota"))])
  func aiUnavailable(_ raw: String, _ reason: AIUnavailableReason) async throws {
    let (api, _) = APITest.api(
      answering: .json(409, #"{"error":{"code":"ai_unavailable","message":"Choose an answer instead.","reason":"\#(raw)"}}"#))
    await #expect(throws: APIError.aiUnavailable(reason: reason, message: "Choose an answer instead.")) {
      try await api.explainQuestion(id: "q1", ExplainInput(text: "words"))
    }
  }

  @Test("a 409 conflict with a refusal names it; one without stays a plain conflict")
  func refusal() async throws {
    let (refusing, _) = APITest.api(
      answering: .json(409, #"{"error":{"code":"conflict","message":"Check the new preview.","refusal":"moved_on"}}"#))
    await #expect(throws: APIError.proposalRefused(.movedOn, message: "Check the new preview.")) {
      try await refusing.confirmProposal(id: Self.id, version: 1)
    }
    let (plain, _) = APITest.api(answering: .json(409, #"{"error":{"code":"conflict","message":"Changed elsewhere."}}"#))
    await #expect(throws: APIError.conflict("Changed elsewhere.")) { try await plain.confirmProposal(id: Self.id, version: 1) }
  }

  @Test("both AI errors say the server's words, have words of their own, and are never a lost deletion answer")
  func words() {
    #expect(APIError.aiUnavailable(reason: .off, message: "AI is off.").userMessage == "AI is off.")
    #expect(APIError.aiUnavailable(reason: .cap, message: "").userMessage.contains("Choose an answer instead"))
    #expect(APIError.proposalRefused(.stale, message: "Explain it again.").userMessage == "Explain it again.")
    #expect(!DeleteAccountUnconfirmed.covers(.aiUnavailable(reason: .outage, message: "")))
    #expect(!DeleteAccountUnconfirmed.covers(.proposalRefused(.movedOn, message: "")))
  }
}
