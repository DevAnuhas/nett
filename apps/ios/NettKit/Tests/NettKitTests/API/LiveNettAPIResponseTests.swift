import Foundation
import Testing

@testable import NettKit

/// What `LiveNettAPI` makes of responses: unwrapped lists, 204s, decoding failures (named by type
/// and path, never by content) and every error the server, a gateway or the network can produce.
@Suite("API: responses and errors")
struct LiveNettAPIResponseTests {
  /// A fixture's response body with `edit` applied (to break it in one place).
  static func fixtureBody(_ name: String, _ edit: (inout JSONValue) -> Void = { _ in }) throws -> String {
    var body = try #require(try ContractFixture.load(name).response.body)
    edit(&body)
    return String(decoding: try JSONEncoder().encode(body), as: UTF8.self)
  }

  // MARK: Wrapped lists

  @Test("wrapped lists are unwrapped; keys the app does not know are ignored")
  func unwrapping() async throws {
    let replies: [String: String] = [
      "institutions": #"{"institutions":[],"note":"new"}"#, "rules": #"{"rules":[],"total":0}"#,
      "people": #"{"people":[]}"#, "devices": #"{"devices":[]}"#, "audit": #"{"entries":[],"more":false}"#,
    ]
    let transport = RecordingTransport { request in
      let path = APITest.apiPath(request)
      let key = String(path.dropFirst("/v1/".count))
      return .json(200, replies[key] ?? "{}")
    }
    let api = APITest.api(transport)
    #expect(try await api.institutions().isEmpty)
    #expect(try await api.rules().isEmpty)
    #expect(try await api.people().isEmpty)
    #expect(try await api.devices().isEmpty)
    #expect(try await api.audit(limit: nil, before: nil).isEmpty)
  }

  @Test("the wrapped lists from the server's fixtures keep every item")
  func unwrappedCounts() async throws {
    for (name, key) in [("get-institutions", "institutions"), ("get-rules", "rules"), ("get-people", "people"),
      ("get-devices", "devices"), ("get-audit", "entries")]
    {
      let fixture = try ContractFixture.load(name)
      guard case .object(let body)? = fixture.response.body, case .array(let items)? = body[key] else {
        Issue.record("\(name) has no \(key) list")
        continue
      }
      let (api, _) = APITest.api(answering: try fixture.reply())
      let count: Int =
        switch key {
        case "institutions": try await api.institutions().count
        case "rules": try await api.rules().count
        case "people": try await api.people().count
        case "devices": try await api.devices().count
        default: try await api.audit(limit: 5, before: nil).count
        }
      #expect(count == items.count, "\(name)")
      #expect(count > 0, "\(name) should have items to prove unwrapping")
    }
  }

  @Test("a wrapper without its list is a decoding error naming the key")
  func missingWrapperKey() async {
    let (api, _) = APITest.api(answering: .json(200, #"{"items":[]}"#))
    await APITest.expectError(.decoding("RulesBody at rules")) { try await api.rules() }
  }

  // MARK: 204 and other 2xx

  @Test("204 calls succeed with no body, and ignore one if it comes")
  func noContent() async throws {
    let (empty, _) = APITest.api(answering: .empty(204))
    try await empty.revokeDevice(id: "d1")
    let push = PushTokenInput(token: String(repeating: "5a", count: 32), environment: .production)
    try await empty.registerPushToken(push)
    let (withBody, _) = APITest.api(answering: .json(200, #"{"ok":true}"#))
    try await withBody.archiveAccount(id: "a1")
  }

  @Test("a call that expects a body gets a 204: a decoding error at the root")
  func unexpectedNoContent() async {
    let (api, _) = APITest.api(answering: .empty(204))
    await APITest.expectError(.decoding("ProfileView at (root)")) { try await api.me() }
  }

  @Test("any 2xx with the body decodes (a 201 from a proxy is still success)")
  func other2xx() async throws {
    let (api, _) = APITest.api(answering: .json(201, try Self.fixtureBody("get-me")))
    #expect(try await api.me().baseCurrency == "LKR")
  }

  // MARK: Decoding failures

  @Test("a wrong type names the type and the path, never the value")
  func typeMismatch() async throws {
    let body = try Self.fixtureBody("get-me") { body in
      guard case .object(var object) = body else { return }
      object["email"] = .integer(42)
      object["digestHour"] = .string("SECRET-VALUE-21")
      body = .object(object)
    }
    let (api, _) = APITest.api(answering: .json(200, body))
    do {
      _ = try await api.me()
      Issue.record("decoded a broken profile")
    } catch let error as APIError {
      guard case .decoding(let message) = error else {
        Issue.record("expected .decoding, got \(error)")
        return
      }
      #expect(message == "ProfileView at digestHour" || message == "ProfileView at email")
      #expect(!message.contains("SECRET") && !message.contains("42"))
    }
  }

  @Test("the path reaches into arrays: items[1].amount.minor")
  func nestedPath() async throws {
    let body = try Self.fixtureBody("get-transactions") { body in
      guard case .object(var page) = body, case .array(var items) = page["items"], items.count > 1,
        case .object(var item) = items[1], case .object(var amount) = item["amount"]
      else { return }
      amount["minor"] = .string("-500.00")
      item["amount"] = .object(amount)
      items[1] = .object(item)
      page["items"] = .array(items)
      body = .object(page)
    }
    let (api, _) = APITest.api(answering: .json(200, body))
    await APITest.expectError(.decoding("Page<TransactionListItem> at items[1].amount.minor")) {
      try await api.transactions(TransactionFilter())
    }
  }

  @Test("a missing key names the key it looked for")
  func missingKey() async throws {
    let body = try Self.fixtureBody("get-plan") { body in
      guard case .object(var screen) = body else { return }
      screen["safeToSpend"] = nil
      body = .object(screen)
    }
    let (api, _) = APITest.api(answering: .json(200, body))
    await APITest.expectError(.decoding("PlanScreen at safeToSpend")) { try await api.plan() }
  }

  @Test("an answer that is not JSON at all (a captive portal page) fails at the root")
  func notJSON() async {
    let (api, _) = APITest.api(
      answering: .response(status: 200, body: Data("<html>Sign in to Wi-Fi</html>".utf8), headers: [:]))
    await APITest.expectError(.decoding("HomeView at (root)")) { try await api.home(queueLimit: nil) }
  }

  @Test("the coding path format", arguments: [
    ([], "(root)"), (["a"], "a"), (["a", 0, "b"], "a[0].b"), ([0, 1], "[0][1]"),
    (["queue", "groups", 2], "queue.groups[2]"),
  ] as [([PathKey], String)])
  func codingPathFormat(_ keys: [PathKey], _ expected: String) {
    #expect(LiveNettAPI.codingPath(keys.map(\.key)) == expected)
  }

  // MARK: Error responses

  /// One row of the error table: a response and the error it means.
  struct ErrorRow: Sendable, CustomTestStringConvertible {
    let label: String
    let status: Int
    let body: String
    let headers: [String: String]
    let expected: APIError

    init(_ label: String, _ status: Int, _ body: String, headers: [String: String] = [:], _ expected: APIError) {
      self.label = label
      self.status = status
      self.body = body
      self.headers = headers
      self.expected = expected
    }

    var testDescription: String { label }

    static func envelope(_ code: String, _ message: String) -> String {
      #"{"error":{"code":"\#(code)","message":"\#(message)"}}"#
    }
  }

  static let errorTable: [ErrorRow] = [
    // The server's envelope: the code decides, the message is kept.
    ErrorRow("invalid_input", 400, ErrorRow.envelope("invalid_input", "Invalid input. amount.minor: Too small"),
      .invalidInput("Invalid input. amount.minor: Too small")),
    ErrorRow("permission_denied", 403, ErrorRow.envelope("permission_denied", "Not in the demo."),
      .permissionDenied("Not in the demo.")),
    ErrorRow("not_found", 404, ErrorRow.envelope("not_found", "Not found."), .notFound("Not found.")),
    ErrorRow("method_not_allowed", 405, ErrorRow.envelope("method_not_allowed", "Use GET or PATCH here."),
      headers: ["Allow": "GET, PATCH"], .server("Use GET or PATCH here.")),
    ErrorRow("conflict", 409, ErrorRow.envelope("conflict", "This already exists."), .conflict("This already exists.")),
    ErrorRow("payload_too_large", 413, ErrorRow.envelope("payload_too_large", "The file is too large (at most 5 MB)."),
      .payloadTooLarge("The file is too large (at most 5 MB).")),
    ErrorRow("unsupported", 422, ErrorRow.envelope("unsupported", "No bank plug-in reads this file."),
      .unsupported("No bank plug-in reads this file.")),
    ErrorRow("rate_limited + Retry-After", 429, ErrorRow.envelope("rate_limited", "Too many requests."),
      headers: ["Retry-After": "37"], .rateLimited(retryAfter: 37, message: "Too many requests.")),
    ErrorRow("rate_limited, no Retry-After", 429, ErrorRow.envelope("rate_limited", "Too many requests."),
      .rateLimited(retryAfter: nil, message: "Too many requests.")),
    ErrorRow("internal", 500, ErrorRow.envelope("internal", "Something went wrong in nett. Try again later."),
      .server("Something went wrong in nett. Try again later.")),
    ErrorRow("a code this app does not know", 418, ErrorRow.envelope("teapot", "Short and stout."),
      .server("Short and stout.")),
    ErrorRow("the code wins over the status", 400, ErrorRow.envelope("conflict", "Changed elsewhere."),
      .conflict("Changed elsewhere.")),
    ErrorRow("an envelope without a message", 404, #"{"error":{"code":"not_found"}}"#, .notFound("")),
    // Not an envelope (a gateway, a proxy, an HTML page): the status decides.
    ErrorRow("400 without an envelope", 400, "", .invalidInput("")),
    ErrorRow("403 without an envelope", 403, "Forbidden", .permissionDenied("")),
    // The app API always answers a missing record with its own envelope; a bare 404 is the gateway
    // saying the function itself is not there (not deployed): never "That isn't there any more".
    ErrorRow("404 from the gateway: the function is not deployed", 404,
      #"{"code":"NOT_FOUND","message":"Requested function was not found"}"#, .serviceUnavailable),
    ErrorRow("404 without any body", 404, "", .serviceUnavailable),
    ErrorRow("405 without an envelope", 405, "", .server("HTTP 405")),
    ErrorRow("409 without an envelope", 409, "", .conflict("")),
    ErrorRow("413 from a proxy", 413, "<html>Request Entity Too Large</html>", .payloadTooLarge("")),
    ErrorRow("422 without an envelope", 422, "", .unsupported("")),
    ErrorRow("429 with Retry-After", 429, "", headers: ["Retry-After": "60"], .rateLimited(retryAfter: 60)),
    ErrorRow("429 with spaces in Retry-After", 429, "", headers: ["retry-after": " 5 "], .rateLimited(retryAfter: 5)),
    ErrorRow("429 with an HTTP-date Retry-After", 429, "", headers: ["Retry-After": "Wed, 21 Oct 2026 07:28:00 GMT"],
      .rateLimited(retryAfter: nil)),
    ErrorRow("429 with a negative Retry-After", 429, "", headers: ["Retry-After": "-1"], .rateLimited(retryAfter: nil)),
    ErrorRow("500 without an envelope", 500, "", .server("HTTP 500")),
    ErrorRow("502 from the gateway", 502, "<html>Bad Gateway</html>", .serviceUnavailable),
    ErrorRow("503 without an envelope", 503, #"{"message":"unavailable"}"#, .serviceUnavailable),
    ErrorRow("504 from the gateway", 504, "", .serviceUnavailable),
    ErrorRow("the app API's own Auth outage (503 unavailable)", 503,
      ErrorRow.envelope("unavailable", "Nett could not check your sign-in just now. Try again in a few seconds."),
      headers: ["Retry-After": "5"], .serviceUnavailable),
    ErrorRow("an error field that is not the envelope", 400, #"{"error":"bad"}"#, .invalidInput("")),
    ErrorRow("a 3xx that reached the client", 304, "", .server("HTTP 304")),
  ]

  @Test("the error table", arguments: errorTable)
  func errorMapping(_ row: ErrorRow) async {
    let tokens = ScriptedTokens()
    let (api, transport) = APITest.api(
      answering: .response(status: row.status, body: Data(row.body.utf8), headers: row.headers), tokens: tokens)
    await APITest.expectError(row.expected) { try await api.me() }
    // Only a 401 is retried.
    #expect(transport.requests.count == 1)
    #expect(tokens.refreshes == 0)
  }

  @Test("the server's own 429 fixture: Retry-After in seconds")
  func rateLimitFixture() async throws {
    let fixture = try ContractFixture.load("error-429-rate-limited")
    let (api, _) = APITest.api(answering: try fixture.reply())
    await APITest.expectError(.rateLimited(retryAfter: 60, message: "Too many requests. Try again in 60 seconds.")) { try await api.updateMe(ProfilePatch(digestHour: 8)) }
  }

  // MARK: Transport failures

  @Test(
    "no connection or no answer in time is offline",
    arguments: [TransportError.offline, .timedOut])
  func offline(_ failure: TransportError) async {
    let (api, _) = APITest.api(answering: .failure(failure))
    await APITest.expectError(.offline) { try await api.home(queueLimit: nil) }
  }

  @Test("a cancelled request stays a cancellation (nothing to show)")
  func transportCancelled() async {
    let (api, _) = APITest.api(answering: .failure(.cancelled))
    await APITest.expectCancellation { try await api.home(queueLimit: nil) }
  }

  @Test("other transport failures are server errors that never carry the URL")
  func otherTransportFailures() async {
    for (failure, expected) in [
      (TransportError.notHTTP, APIError.server("The answer was not HTTP.")),
      (.failed(code: URLError.badServerResponse.rawValue), .server("The connection failed (URL error -1011).")),
    ] {
      let (api, _) = APITest.api(answering: .failure(failure))
      await APITest.expectError(expected) { try await api.transaction(id: "secret-path-id") }
    }
  }

  @Test("a raw URLError from a transport is classified the same way")
  func rawURLError() async {
    struct Throwing: HTTPTransport {
      let error: any Error
      func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) { throw error }
    }
    let offline = APITest.api(Throwing(error: URLError(.notConnectedToInternet)))
    await APITest.expectError(.offline) { try await offline.me() }
    let cancelled = APITest.api(Throwing(error: URLError(.cancelled)))
    await APITest.expectCancellation { try await cancelled.me() }
    let other = APITest.api(Throwing(error: CocoaError(.fileNoSuchFile)))
    await APITest.expectError(.server("The connection failed (URL error \(URLError.unknown.rawValue)).")) {
      try await other.me()
    }
  }

  // MARK: Token provider failures

  /// An `AuthError` from `validAccessToken()` and what the call throws (nil: a cancellation).
  static let authTable: [(AuthError, APIError?)] = [
    (.signedOut, .unauthorized), (.sessionExpired, .unauthorized), (.unauthorized, .unauthorized),
    (.offline, .offline), (.cancelled, nil), (.tooManyRequests(retryAfter: 12), .rateLimited(retryAfter: 12)),
    (.server(status: 503, code: nil), .server("The session could not be refreshed.")),
    (.invalidResponse, .server("The session could not be refreshed.")),
    (.storageFailed, .server("The session could not be refreshed.")),
  ]

  @Test("the token provider's failures, before anything is sent", arguments: authTable.indices)
  func tokenFailures(_ index: Int) async {
    let (auth, expected) = Self.authTable[index]
    let tokens = ScriptedTokens(validError: auth)
    let (api, transport) = APITest.api(answering: .json(200, "{}"), tokens: tokens)
    if let expected {
      await APITest.expectError(expected) { try await api.me() }
    } else {
      await APITest.expectCancellation { try await api.me() }
    }
    #expect(transport.requests.isEmpty)
  }
}

/// A coding key for the path-format test: a name or an index.
struct PathKey: Sendable, ExpressibleByStringLiteral, ExpressibleByIntegerLiteral {
  let key: any CodingKey & Sendable

  init(stringLiteral value: String) { key = NameKey(name: value) }
  init(integerLiteral value: Int) { key = IndexKey(intValue: value) }

  struct NameKey: CodingKey, Sendable {
    let stringValue: String
    var intValue: Int? { nil }
    init(name: String) { stringValue = name }
    init?(stringValue: String) { self.stringValue = stringValue }
    init?(intValue: Int) { nil }
  }

  struct IndexKey: CodingKey, Sendable {
    let intValue: Int?
    var stringValue: String { "Index \(intValue ?? 0)" }
    init(intValue: Int) { self.intValue = intValue }
    init?(stringValue: String) { nil }
  }
}
