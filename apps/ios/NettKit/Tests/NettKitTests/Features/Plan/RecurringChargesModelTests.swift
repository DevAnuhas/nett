import Foundation
import Testing

@testable import NettKit

@Suite("Recurring suggestions and decisions")
@MainActor
struct RecurringChargesModelTests {
  @Test("the decision sends the reviewed evidence and refreshes after success or conflict", arguments: [true, false])
  func decides(accepted: Bool) async throws {
    let (_, sessions, _, _) = Shell.auth([], clock: TestClock())
    let transport = RecordingTransport([
      Self.suggestions, accepted ? .empty(204) : Self.conflict, Self.confirmed,
    ])
    let model = RecurringChargesModel(api: APITest.api(transport, tokens: sessions), sessions: sessions, userId: Shell.userId)

    await model.load()
    let planned = try #require(model.suggestions.first)
    #expect(planned.amount.minor == 120_000)
    #expect(planned.cadence == .quarterly)
    let notice = await model.decide(planned, as: .confirmed)
    #expect(notice == (accepted ? "Recurring charge confirmed" : "The charges changed. Review the latest evidence."))
    #expect(model.suggestions.isEmpty)
    let saved = try #require(model.confirmed.first)
    #expect(saved.nextExpected == nil)
    #expect(transport.requests.map { APITest.apiPath($0) } == ["/v1/recurring", "/v1/recurring/decision", "/v1/recurring"])
    let request = try #require(transport.requests.dropFirst().first)
    let body = try #require(request.httpBody)
    #expect(try JSONDecoder.nett.decode(RecurringDecisionInput.self, from: body) ==
      RecurringDecisionInput(seriesId: planned.seriesId, evidenceVersion: planned.evidenceVersion, decision: .confirmed))
  }

  @Test("each button says what it records")
  func labels() {
    #expect(RecurringChargesModel.label(.confirmed) == "Confirm recurring")
    #expect(RecurringChargesModel.label(.dismissed) == "Not recurring")
  }

  @Test("a second tap waits and a late refusal cannot retry under the replacement session")
  func replacementSession() async throws {
    let clock = TestClock()
    let (_, sessions, _, _) = Shell.auth([], clock: clock)
    let gate = TestGate()
    let transport = RecordingTransport { request in
      if request.httpMethod == "GET" { return Self.suggestions }
      await gate.wait()
      return .json(401, #"{"error":{"code":"unauthorized","message":"Sign in again."}}"#)
    }
    let model = RecurringChargesModel(api: APITest.api(transport, tokens: sessions), sessions: sessions, userId: Shell.userId)
    await model.load()
    let planned = try #require(model.suggestions.first)
    let first = Task { await model.decide(planned, as: .dismissed) }
    while transport.requests.count < 2 { await Task.yield() }
    #expect(await model.decide(planned, as: .confirmed) == nil)
    try await sessions.signIn(Shell.session(userId: Shell.otherUser, clock: clock))
    await gate.open()
    #expect(await first.value == nil)
    #expect(transport.requests.count == 2)
  }

  nonisolated private static let suggestions = RecordingTransport.Reply.json(200, """
    {"confirmed":[],"suggestions":[{\(charge),"nextExpected":"2026-12-15"}]}
    """)
  nonisolated private static let confirmed = RecordingTransport.Reply.json(200, """
    {"suggestions":[],"confirmed":[{\(charge),"nextExpected":null}]}
    """)
  nonisolated private static let conflict = RecordingTransport.Reply.json(409, """
    {"error":{"code":"conflict","message":"The charges changed. Review the latest evidence."}}
    """)
  nonisolated private static let charge = """
    "seriesId":"\(String(repeating: "a", count: 64))","evidenceVersion":"\(String(repeating: "b", count: 64))",
    "merchant":"Sample Hosting","amount":{"minor":120000,"currency":"LKR"},"cadence":"quarterly",
    "evidence":[{"id":"sample-payment","date":"2026-09-15"}]
    """
}
