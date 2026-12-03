import Foundation
import Testing

@testable import NettKit

@Suite("Ingest: client and gate")
struct IngestTests {
  static let url = URL(string: "https://project.supabase.test/functions/v1/ingest")!
  static let token = "nett_dev_" + String(repeating: "A", count: 32)
  static let colombo = TimeZone(identifier: "Asia/Colombo")!
  /// 2026-12-04T03:45:02Z = 09:15:02 in Colombo.
  static let instant = Date(timeIntervalSince1970: 1_796_355_902)
  static let alert =
    "Dear Cardholder, Purchase at SAMPLE CAFE COLOMBO 05 LK for LKR 850.00 on 17/11/26 02:34 PM has been authorised on your debit card ending #1234."

  func client(_ replies: [RecordingTransport.Reply], zone: TimeZone = colombo) -> (IngestClient, RecordingTransport) {
    let transport = RecordingTransport(replies)
    return (IngestClient(url: Self.url, transport: transport, timeZone: zone), transport)
  }

  @Test("POST to ingest with the device token and { text, sender, received_at }")
  func requestShape() async throws {
    let (client, transport) = client([.json(202, #"{"status":"accepted"}"#)])
    let outcome = await client.send(text: Self.alert, sender: "COMBANK", receivedAt: Self.instant, token: Self.token)
    #expect(outcome == .accepted)
    let request = try #require(transport.requests.first)
    #expect(request.httpMethod == "POST")
    #expect(request.url == Self.url)
    #expect(request.header("Authorization") == "Bearer \(Self.token)")
    #expect(request.header("Content-Type") == "application/json")
    #expect(request.header("apikey") == nil)
    #expect(
      KitJSON.object(request.httpBody)
        == ["text": Self.alert, "sender": "COMBANK", "received_at": "2026-12-04T09:15:02+05:30"])
  }

  @Test("a missing or blank sender is left out; a padded one is trimmed", arguments: [nil, "", "   ", "\n"] as [String?])
  func blankSender(sender: String?) async throws {
    let (client, transport) = client([.json(202)])
    _ = await client.send(text: "t", sender: sender, receivedAt: Self.instant, token: Self.token)
    let body = try #require(KitJSON.object(transport.requests.first?.httpBody))
    #expect(body["sender"] == nil)
    #expect(body.count == 2)
  }

  @Test("the text goes as it arrived, invisible characters and all")
  func textUntouched() async throws {
    let (client, transport) = client([.json(202)])
    let text = "  Purchase\u{200B} at X\n"
    _ = await client.send(text: text, sender: " SAMPATH ", receivedAt: Self.instant, token: Self.token)
    let body = try #require(KitJSON.object(transport.requests.first?.httpBody))
    #expect(body["text"] as? String == text)
    #expect(body["sender"] as? String == "SAMPATH")
  }

  @Test(
    "received_at carries the phone's own UTC offset",
    arguments: [
      ("Asia/Colombo", "2026-12-04T09:15:02+05:30"),
      ("UTC", "2026-12-04T03:45:02+00:00"),
      ("America/St_Johns", "2026-12-04T00:15:02-03:30"),
      ("Asia/Kathmandu", "2026-12-04T09:30:02+05:45"),
      ("Pacific/Kiritimati", "2026-12-04T17:45:02+14:00"),
    ])
  func receivedAt(zone: String, expected: String) throws {
    let timeZone = try #require(TimeZone(identifier: zone))
    #expect(IngestClient.receivedAt(Self.instant, timeZone: timeZone) == expected)
  }

  @Test("received_at follows daylight saving at that instant, and matches the server's pattern")
  func daylightSaving() throws {
    let london = try #require(TimeZone(identifier: "Europe/London"))
    let summer = Date(timeIntervalSince1970: 1_782_000_000)  // July 2026
    let value = IngestClient.receivedAt(summer, timeZone: london)
    #expect(value.hasSuffix("+01:00"))
    #expect(value.wholeMatch(of: /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}/) != nil)
  }

  @Test(
    "every answer maps to an outcome (§8.2)",
    arguments: [
      (202, #"{"status":"accepted"}"#, IngestOutcome.accepted),
      (200, #"{"status":"duplicate"}"#, .duplicate),
      (202, #"{"status":"dropped"}"#, .dropped),
      (202, #"{"status":"test"}"#, .test),
      (202, #"{"status":"something_new"}"#, .accepted),
      (202, "", .accepted),
      (400, #"{"error":"invalid_request","message":"received_at is in the future"}"#, .rejected),
      (401, #"{"error":"unauthorized"}"#, .disconnected),
      (403, #"{"error":"forbidden"}"#, .notAllowed),
      (413, #"{"error":"payload_too_large"}"#, .tooLong),
      (415, #"{"error":"unsupported_media_type"}"#, .failed(status: 415)),
      (500, #"{"error":"internal"}"#, .failed(status: 500)),
      (503, #"{"error":"unavailable"}"#, .unavailable),
    ])
  func outcomes(status: Int, body: String, expected: IngestOutcome) async {
    let (client, _) = client([.json(status, body)])
    #expect(await client.send(text: "t", sender: nil, receivedAt: Self.instant, token: Self.token) == expected)
  }

  @Test("429 keeps the server's Retry-After")
  func rateLimited() async {
    let (client, _) = client([.json(429, #"{"error":"rate_limited"}"#, headers: ["Retry-After": "60"])])
    let outcome = await client.send(text: "t", sender: nil, receivedAt: Self.instant, token: Self.token)
    #expect(outcome == .rateLimited(retryAfter: 60))
    #expect(outcome.message == "Too many texts at once, try later")
  }

  @Test("no connection is offline; a cancelled request is cancelled")
  func transport() async {
    let (offline, _) = client([.failure(.offline)])
    #expect(await offline.send(text: "t", sender: nil, receivedAt: Self.instant, token: Self.token) == .offline)
    let (slow, _) = client([.failure(.timedOut)])
    #expect(await slow.send(text: "t", sender: nil, receivedAt: Self.instant, token: Self.token) == .offline)
    let (cancelled, _) = client([.failure(.cancelled)])
    #expect(await cancelled.send(text: "t", sender: nil, receivedAt: Self.instant, token: Self.token) == .cancelled)
  }

  @Test("accepted, duplicate, dropped and test are all success; the rest are not")
  func success() {
    let good: [IngestOutcome] = [.accepted, .duplicate, .dropped, .test]
    let bad: [IngestOutcome] = [
      .disconnected, .rateLimited(retryAfter: nil), .tooLong, .rejected, .notAllowed, .unavailable,
      .failed(status: 500), .offline, .cancelled,
    ]
    #expect(good.allSatisfy { $0.isSuccess })
    #expect(!bad.contains { $0.isSuccess })
  }

  @Test("the contract's words for a revoked token and a burst")
  func messages() {
    #expect(IngestOutcome.disconnected.message == "This iPhone is no longer connected. Open nett to reconnect.")
    #expect(IngestOutcome.rateLimited(retryAfter: 60).message == "Too many texts at once, try later")
    #expect(SaveTextResult.notBankAlert.message == "Not a bank alert, nothing sent")
    #expect(SaveTextResult.oneTimeCode.message == "One-time code, nothing sent")
    #expect(SaveTextResult.sent(.test).message == "Connected")
  }

  // MARK: Gate

  func gate(_ replies: [RecordingTransport.Reply]) -> (IngestGate, RecordingTransport) {
    let transport = RecordingTransport(replies)
    let client = IngestClient(url: Self.url, transport: transport, timeZone: Self.colombo)
    return (IngestGate(client: client, now: { Self.instant }), transport)
  }

  @Test(
    "a one-time code or a personal text never makes a request",
    arguments: [
      ("000000 is the OTP for LKR 5,000.00 txn from your card ending 1234", SaveTextResult.oneTimeCode),
      ("Your O\u{200B}TP for LKR 5,000.00 from your card ending 1234 is 000000", .oneTimeCode),
      ("I took 5000 from your card ending 1234 lol", .notBankAlert),
      ("Hey, are we still on for lunch at 1?", .notBankAlert),
    ])
  func filtered(text: String, expected: SaveTextResult) async {
    let (gate, transport) = gate([])
    #expect(await gate.save(text: text, sender: "COMBANK", token: Self.token) == expected)
    #expect(transport.requests.isEmpty)
  }

  @Test("an OTP is stopped even when this iPhone is not connected")
  func otpBeforeToken() async {
    let (gate, _) = gate([])
    #expect(await gate.save(text: "Your login code: 000000", sender: nil, token: nil) == .oneTimeCode)
  }

  @Test("a bank alert goes out with received_at = now")
  func sends() async throws {
    let (gate, transport) = gate([.json(202, #"{"status":"accepted"}"#)])
    #expect(await gate.save(text: Self.alert, sender: "COMBANK", token: Self.token) == .sent(.accepted))
    #expect(KitJSON.object(transport.requests.first?.httpBody)?["received_at"] as? String == "2026-12-04T09:15:02+05:30")
  }

  @Test("no token: not connected, and nothing sent", arguments: [nil, ""] as [String?])
  func notConnected(token: String?) async {
    let (gate, transport) = gate([])
    #expect(await gate.save(text: Self.alert, sender: nil, token: token) == .notConnected)
    #expect(transport.requests.isEmpty)
  }

  @Test("Test it sends the Shortcut's test alert through the same filter, without a sender")
  func testAlert() async throws {
    let (gate, transport) = gate([.json(202, #"{"status":"test"}"#)])
    let result = await gate.testAlert(token: Self.token)
    #expect(result == .sent(.test))
    #expect(result.isSuccess)
    let body = try #require(KitJSON.object(transport.requests.first?.httpBody))
    #expect(body["text"] as? String == SMSPatterns.testAlert)
    #expect(body["sender"] == nil)
  }

  @Test("a revoked token reads as disconnected through the gate")
  func revoked() async {
    let (gate, _) = gate([.json(401, #"{"error":"unauthorized"}"#)])
    let result = await gate.save(text: Self.alert, sender: nil, token: Self.token)
    #expect(result == .sent(.disconnected))
    #expect(!result.isSuccess)
  }
}
