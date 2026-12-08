import Foundation
import Synchronization
import Testing

@testable import NettKit

/// A 401 refreshes the session once and retries once; a wave of 401s shares one refresh.
@Suite("API: 401, refresh and retry")
struct LiveNettAPIRetryTests {
  static let unauthorized = RecordingTransport.Reply.json(
    401, #"{"error":{"code":"unauthorized","message":"The access token has expired."}}"#,
    headers: ["WWW-Authenticate": "Bearer"])

  static func profileReply() throws -> RecordingTransport.Reply {
    try ContractFixture.load("get-me").reply()
  }

  /// Answers 401 to `refused` and `accepted` (built per request) to anything else.
  static func transport(
    refusing refused: String, accepted: @escaping @Sendable (URLRequest) -> RecordingTransport.Reply
  ) -> RecordingTransport {
    RecordingTransport { request in
      request.header("Authorization") == "Bearer \(refused)" ? unauthorized : accepted(request)
    }
  }

  // MARK: One call

  @Test("401, then a refreshed token works: the same request again with the new token")
  func retryOnce() async throws {
    let tokens = ScriptedTokens()
    let ok = try Self.profileReply()
    let transport = Self.transport(refusing: "access-1") { _ in ok }
    let api = APITest.api(transport, tokens: tokens)
    let profile = try await api.updateMe(ProfilePatch(digestHour: 21))
    #expect(profile.baseCurrency == "LKR")
    #expect(tokens.refreshes == 1)
    let requests = transport.requests
    #expect(requests.count == 2)
    #expect(requests.map { $0.header("Authorization") } == ["Bearer access-1", "Bearer access-2"])
    // Nothing but the token changes: method, URL, headers and body are the same.
    #expect(requests[0].httpMethod == requests[1].httpMethod)
    #expect(requests[0].url == requests[1].url)
    #expect(requests[0].httpBody == requests[1].httpBody)
    #expect(requests[1].header("X-Nett-Client") == apiTestClient)
    #expect(requests[1].header("Content-Type") == "application/json")
  }

  @Test("a 401 on a 204 call is retried too")
  func retryNoContent() async throws {
    let tokens = ScriptedTokens()
    let transport = Self.transport(refusing: "access-1") { _ in .empty(204) }
    try await APITest.api(transport, tokens: tokens).revokeDevice(id: "d1")
    #expect(transport.requests.count == 2)
    #expect(tokens.refreshes == 1)
  }

  @Test("a second 401 is unauthorized: one refresh, two requests, no third try")
  func secondUnauthorized() async {
    let tokens = ScriptedTokens()
    let (api, transport) = APITest.api(answering: Self.unauthorized, tokens: tokens)
    await APITest.expectError(.unauthorized) { try await api.home(queueLimit: nil) }
    #expect(transport.requests.count == 2)
    #expect(tokens.refreshes == 1)
  }

  @Test("a 401 without the envelope (a gateway refusing the JWT) is retried the same way")
  func bareUnauthorized() async throws {
    let tokens = ScriptedTokens()
    let ok = try Self.profileReply()
    let transport = RecordingTransport { request in
      request.header("Authorization") == "Bearer access-1"
        ? .json(401, #"{"code":401,"message":"Invalid JWT"}"#) : ok
    }
    _ = try await APITest.api(transport, tokens: tokens).me()
    #expect(transport.requests.count == 2)
  }

  @Test(
    "the refresh failing: the session is gone -> unauthorized; offline -> offline; nothing is resent",
    arguments: [(AuthError.sessionExpired, APIError.unauthorized), (.signedOut, .unauthorized), (.offline, .offline),
      (.tooManyRequests(retryAfter: 9), .rateLimited(retryAfter: 9))])
  func refreshFails(_ auth: AuthError, _ expected: APIError) async {
    let tokens = ScriptedTokens(refreshError: auth)
    let (api, transport) = APITest.api(answering: Self.unauthorized, tokens: tokens)
    await APITest.expectError(expected) { try await api.me() }
    #expect(transport.requests.count == 1)
  }

  @Test("after the retry, other errors map as usual")
  func retryThenOtherError() async {
    let tokens = ScriptedTokens()
    let transport = Self.transport(refusing: "access-1") { _ in
      .json(404, #"{"error":{"code":"not_found","message":"Not found."}}"#)
    }
    await APITest.expectError(.notFound("Not found.")) {
      try await APITest.api(transport, tokens: tokens).transaction(id: "t1")
    }
    #expect(transport.requests.count == 2)
  }

  @Test(
    "no status but 401 is retried, and no refresh happens",
    arguments: [400, 403, 404, 405, 409, 413, 422, 429, 500, 503])
  func onlyUnauthorizedRetries(_ status: Int) async {
    let tokens = ScriptedTokens()
    let (api, transport) = APITest.api(answering: .json(status, "{}"), tokens: tokens)
    _ = try? await api.me()
    #expect(transport.requests.count == 1)
    #expect(tokens.refreshes == 0)
  }

  @Test("cancelled while the first answer was on its way: no refresh, no retry")
  func cancelledBeforeRetry() async throws {
    let gate = TestGate()
    let tokens = ScriptedTokens()
    let transport = RecordingTransport { _ in
      await gate.wait()
      return Self.unauthorized
    }
    let api = APITest.api(transport, tokens: tokens)
    let call = Task { try await api.me() }
    while transport.requests.isEmpty { await Task.yield() }
    call.cancel()
    await gate.open()
    await APITest.expectCancellation { try await call.value }
    #expect(tokens.refreshes == 0)
    #expect(transport.requests.count == 1)
  }

  @Test("an authenticated write stops if its session changes before the retry", arguments: [false, true])
  func retryKeepsSession(_ deleting: Bool) async throws {
    let clock = TestClock()
    let reply = TestGate()
    let (_, sessions, _, _) = Shell.auth([], clock: clock)
    var replacement = try #require(await sessions.currentSession)
    replacement.userId = Shell.otherUser
    replacement.accessToken = "replacement-access"
    replacement.refreshToken = "replacement-refresh"
    let transport = RecordingTransport { _ in
      await reply.wait()
      return Self.unauthorized
    }
    let api = APITest.api(transport, tokens: sessions)
    let write = Task {
      if deleting {
        _ = try await api.deleteAccount(DeleteAccountInput(confirmation: "delete my account"))
      } else {
        _ = try await api.updateMe(ProfilePatch(aiEnabled: true, aiConsent: .init(version: AIDisclosure.current.version)))
      }
    }
    while transport.requests.isEmpty { await Task.yield() }
    try await sessions.signIn(replacement)
    await reply.open()
    await APITest.expectCancellation { try await write.value }
    #expect(transport.requests.count == 1)
    if !deleting {
      let request = try #require(transport.requests.first)
      #expect(APITest.formQueryObject(request) == ["capability": "ai-settings-v1"])
    }
    #expect(await sessions.currentSession == replacement)
  }

  // MARK: Waves

  @Test("a wave of 401s at once shares one refresh (the provider is single-flight)")
  func simultaneousWave() async throws {
    let calls = 25
    let gate = TestGate()
    let tokens = SingleFlightTokens(gate: gate)
    let ok = try Self.profileReply()
    let transport = Self.transport(refusing: "access-1") { _ in ok }
    let api = APITest.api(transport, tokens: tokens)
    let results = try await withThrowingTaskGroup(of: ProfileView.self) { group in
      for _ in 0..<calls { group.addTask { try await api.me() } }
      // Every call has been refused and is waiting for the same refresh before it finishes.
      while await tokens.waiting < calls { await Task.yield() }
      await gate.open()
      return try await group.reduce(into: [ProfileView]()) { $0.append($1) }
    }
    #expect(results.count == calls)
    #expect(await tokens.refreshes == 1)
    let authorizations = transport.requests.map { $0.header("Authorization") ?? "" }
    #expect(authorizations.count == 2 * calls)
    #expect(authorizations.filter { $0 == "Bearer access-2" }.count == calls)
  }

  @Test("a 401 that arrives after the wave's refresh finished uses the new token, no second refresh")
  func staggeredWave() async throws {
    // ScriptedTokens refreshes on every call (no single-flight): only the client can avoid a
    // second refresh here.
    let tokens = ScriptedTokens()
    let slow = TestGate()
    let ok = try Self.profileReply()
    let transport = RecordingTransport { request in
      let path = APITest.apiPath(request)
      guard request.header("Authorization") == "Bearer access-1" else {
        return path == "/v1/rules" ? .json(200, #"{"rules":[]}"#) : ok
      }
      // The rules call's first answer is held back until the profile call has refreshed.
      if path == "/v1/rules" { await slow.wait() }
      return Self.unauthorized
    }
    let api = APITest.api(transport, tokens: tokens)
    let slowCall = Task { try await api.rules() }
    while !transport.requests.contains(where: { APITest.apiPath($0) == "/v1/rules" }) { await Task.yield() }
    _ = try await api.me()
    #expect(tokens.refreshes == 1)
    await slow.open()
    #expect(try await slowCall.value.isEmpty)
    #expect(tokens.refreshes == 1)
    let rules = transport.requests.filter { APITest.apiPath($0) == "/v1/rules" }
    #expect(rules.map { $0.header("Authorization") } == ["Bearer access-1", "Bearer access-2"])
  }

  /// A GoTrue stand-in that counts refreshes and holds each one until `gate` opens.
  final class CountingRefresher: SessionRefreshing {
    private let count = Mutex(0)
    private let gate: TestGate
    private let expiresAt: Int

    init(gate: TestGate, expiresAt: Int) {
      self.gate = gate
      self.expiresAt = expiresAt
    }

    var refreshes: Int { count.withLock { $0 } }

    func refresh(_ refreshToken: String) async throws(AuthError) -> AuthSession {
      let n = count.withLock { count in
        count += 1
        return count
      }
      await gate.wait()
      return AuthSession(
        accessToken: "access-\(n + 1)", refreshToken: "refresh-\(n + 1)", expiresAt: expiresAt,
        userId: GoTrueSamples.userId, email: nil)
    }

    func signOut(accessToken: String) async throws(AuthError) {}
  }

  @Test("with the real SessionManager: a wave of 401s makes exactly one refresh and every call succeeds")
  func sessionManagerWave() async throws {
    let calls = 30
    let clock = TestClock()
    let gate = TestGate()
    let refresher = CountingRefresher(gate: gate, expiresAt: clock.unixSeconds + 7_200)
    let store = MemorySessionStore(
      AuthSession(
        accessToken: "access-1", refreshToken: "refresh-1", expiresAt: clock.unixSeconds + 3_600,
        userId: GoTrueSamples.userId, email: nil))
    let sessions = SessionManager(refresher: refresher, store: store, now: clock.now)
    let ok = try Self.profileReply()
    let transport = Self.transport(refusing: "access-1") { _ in ok }
    let api = APITest.api(transport, tokens: sessions)
    let results = try await withThrowingTaskGroup(of: ProfileView.self) { group in
      for _ in 0..<calls { group.addTask { try await api.me() } }
      while await sessions.refreshWaiters < calls { await Task.yield() }
      await gate.open()
      return try await group.reduce(into: [ProfileView]()) { $0.append($1) }
    }
    #expect(results.count == calls)
    #expect(refresher.refreshes == 1)
    #expect(store.session?.accessToken == "access-2")
    #expect(transport.requests.filter { $0.header("Authorization") == "Bearer access-2" }.count == calls)
  }

  @Test("with the real SessionManager: a refused refresh token signs out and the call is unauthorized")
  func sessionManagerRejected() async throws {
    let clock = TestClock()
    let store = MemorySessionStore(
      AuthSession(
        accessToken: "access-1", refreshToken: "refresh-1", expiresAt: clock.unixSeconds + 3_600,
        userId: GoTrueSamples.userId, email: nil))
    let goTrue = GoTrueClient(
      config: testConfig,
      transport: RecordingTransport([
        .json(400, #"{"code":"refresh_token_not_found","message":"Invalid Refresh Token"}"#)
      ]),
      now: clock.now)
    let sessions = SessionManager(refresher: goTrue, store: store, now: clock.now)
    let (api, transport) = APITest.api(answering: Self.unauthorized, tokens: sessions)
    await APITest.expectError(.unauthorized) { try await api.me() }
    #expect(transport.requests.count == 1)
    #expect(await sessions.state == .signedOut)
    // Signed out: the next call fails before anything is sent.
    await APITest.expectError(.unauthorized) { try await api.me() }
    #expect(transport.requests.count == 1)
  }
}
