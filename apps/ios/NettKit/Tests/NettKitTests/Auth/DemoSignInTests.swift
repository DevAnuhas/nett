import Foundation
import Testing

@testable import NettKit

/// The demo's one-time tokens, in order: each call answers the next result (or throws its error).
actor ScriptedDemoMint: DemoSessionMinting {
  private var results: [Result<DemoSession, any Error>]
  private(set) var calls = 0

  init(_ results: [Result<DemoSession, any Error>]) {
    self.results = results
  }

  static func token(_ hash: String) -> Result<DemoSession, any Error> {
    .success(DemoSession(tokenHash: hash, type: .magiclink))
  }

  func demoSession() async throws -> DemoSession {
    calls += 1
    guard !results.isEmpty else { throw APIError.offline }
    return try results.removeFirst().get()
  }
}

/// "Explore the demo" (D8, docs/ios/API.md "Explore the demo"): the app API mints the demo's
/// one-time token and Auth verifies it here, as a sign-in link's token. Auth keeps one magic-link
/// token per account, so a token another visitor's mint replaced is asked for once more.
@Suite("Auth: Explore the demo")
struct DemoSignInTests {
  let clock = TestClock()

  struct Harness {
    let service: SignInService
    let sessions: SessionManager
    let transport: RecordingTransport
    let mint: ScriptedDemoMint
  }

  func harness(
    mint results: [Result<DemoSession, any Error>], auth replies: [RecordingTransport.Reply] = [],
    signedIn: Bool = false
  ) -> Harness {
    let (client, sessions, transport, _) = Shell.auth(replies, signedIn: signedIn, clock: clock)
    let mint = ScriptedDemoMint(results)
    let pending = PendingPKCEStore(keychain: InMemoryKeychain(), now: clock.now)
    let service = SignInService(client: client, sessions: sessions, pending: pending, demo: mint)
    return Harness(service: service, sessions: sessions, transport: transport, mint: mint)
  }

  static let session = RecordingTransport.Reply.json(200, GoTrueSamples.session())
  /// Auth refusing a token another mint replaced, as it refuses a used sign-in link.
  static let stale = RecordingTransport.Reply.json(
    403, #"{"code":"otp_expired","message":"Email link is invalid or has expired"}"#)

  @Test("signs in with the app API's token, verified with Auth as a magic link, and keeps the session")
  func signsIn() async throws {
    let h = harness(mint: [ScriptedDemoMint.token("demo-hash")], auth: [Self.session])
    try await h.service.signInDemo()
    #expect(await h.sessions.currentSession != nil)
    #expect(await h.mint.calls == 1)
    let request = try #require(h.transport.requests.first)
    #expect(request.url?.path().hasSuffix("/auth/v1/verify") == true)
    let body = try #require(request.httpBody.flatMap { try JSONSerialization.jsonObject(with: $0) as? [String: String] })
    #expect(body == ["type": "magiclink", "token_hash": "demo-hash"])
  }

  @Test("a token another visitor's mint replaced is asked for once more, as the web tries twice")
  func retriesOnce() async throws {
    let h = harness(
      mint: [ScriptedDemoMint.token("first"), ScriptedDemoMint.token("second")], auth: [Self.stale, Self.session])
    try await h.service.signInDemo()
    #expect(await h.mint.calls == 2)
    #expect(await h.sessions.currentSession != nil)
    #expect(try h.transport.requests.map(Self.verifiedHash) == ["first", "second"], "the retry verifies the fresh token")
  }

  /// The token hash a `/verify` request carried.
  static func verifiedHash(_ request: URLRequest) throws -> String? {
    let body = try #require(request.httpBody.flatMap { try JSONSerialization.jsonObject(with: $0) as? [String: String] })
    return body["token_hash"]
  }

  @Test(
    "Auth refusing for another reason is said as sign-in says it, and nothing is asked for again",
    arguments: [
      (
        RecordingTransport.Reply.json(500, #"{"code":"unexpected_failure","message":"Sample failure"}"#),
        AuthError.server(status: 500, code: "unexpected_failure")
      ),
      (
        RecordingTransport.Reply.json(
          429, #"{"code":"over_request_rate_limit","msg":"Request rate limit reached"}"#, headers: ["Retry-After": "9"]),
        AuthError.tooManyRequests(retryAfter: 9)
      ),
    ])
  func noRetryOnOtherRefusals(_ reply: RecordingTransport.Reply, _ expected: AuthError) async throws {
    let h = harness(
      mint: [ScriptedDemoMint.token("first"), ScriptedDemoMint.token("second")], auth: [reply, Self.session])
    await #expect(throws: expected) { try await h.service.signInDemo() }
    #expect(await h.mint.calls == 1)
    #expect(h.transport.requests.count == 1)
    #expect(await h.sessions.currentSession == nil)
  }

  @Test("stale twice: the demo isn't available, and nothing is kept")
  func staleTwice() async throws {
    let h = harness(
      mint: [ScriptedDemoMint.token("first"), ScriptedDemoMint.token("second"), ScriptedDemoMint.token("third")],
      auth: [Self.stale, Self.stale, Self.session])
    await #expect(throws: AuthError.demoUnavailable) { try await h.service.signInDemo() }
    #expect(await h.mint.calls == 2)
    #expect(await h.sessions.currentSession == nil)
  }

  @Test(
    "the app API's refusals say the demo isn't available; no connection says so; a cancel is quiet; Auth is never asked",
    arguments: [
      (APIError.conflict("The demo is not available right now. Sign in with your email instead.") as any Error, AuthError.demoUnavailable),
      (APIError.serviceUnavailable as any Error, AuthError.demoUnavailable),
      (APIError.server("HTTP 500") as any Error, AuthError.demoUnavailable),
      (APIError.decoding("type") as any Error, AuthError.demoUnavailable),
      (APIError.offline as any Error, AuthError.offline),
      (CancellationError() as any Error, AuthError.cancelled),
    ])
  func refused(_ failure: any Error, _ expected: AuthError) async throws {
    let h = harness(mint: [.failure(failure)], auth: [Self.session])
    await #expect(throws: expected) { try await h.service.signInDemo() }
    #expect(h.transport.requests.isEmpty)
    #expect(await h.sessions.currentSession == nil)
  }

  @Test("never while someone is signed in: another account goes through Sign out, and nothing is minted")
  func notWhileSignedIn() async throws {
    let h = harness(mint: [ScriptedDemoMint.token("demo-hash")], auth: [Self.session], signedIn: true)
    await #expect(throws: AuthError.alreadySignedIn) { try await h.service.signInDemo() }
    #expect(await h.mint.calls == 0)
    #expect(h.transport.requests.isEmpty)
  }

  @Test("a build with no demo to ask says the demo isn't available")
  func noDemo() async throws {
    let (client, sessions, transport, _) = Shell.auth([Self.session], signedIn: false, clock: clock)
    let service = SignInService(
      client: client, sessions: sessions, pending: PendingPKCEStore(keychain: InMemoryKeychain(), now: clock.now))
    await #expect(throws: AuthError.demoUnavailable) { try await service.signInDemo() }
    #expect(transport.requests.isEmpty)
  }

  @Test("says what the web's sign-in says when the demo can't be entered, word for word")
  func words() throws {
    let core = try String(contentsOf: KitRepo.url("packages/core/src/demo-words.ts"), encoding: .utf8)
    let message = try #require(AuthError.demoUnavailable.message)
    #expect(core.contains("'\(message)'"), "the app's words differ from @nett/core's DEMO_UNAVAILABLE_MESSAGE")
  }
}

@Suite("Sign in: Explore the demo on the screen")
@MainActor
struct DemoSignInModelTests {
  let clock = TestClock()

  func model(
    mint results: [Result<DemoSession, any Error>], auth replies: [RecordingTransport.Reply]
  ) -> (SignInModel, SessionManager) {
    let (client, sessions, _, _) = Shell.auth(replies, signedIn: false, clock: clock)
    let pending = PendingPKCEStore(keychain: InMemoryKeychain(), now: clock.now)
    let service = SignInService(client: client, sessions: sessions, pending: pending, demo: ScriptedDemoMint(results))
    return (SignInModel(service: service, now: clock.now), sessions)
  }

  @Test("the web's words: the button and the line under it, as the web's DemoEntry says them")
  func copy() throws {
    #expect(SignInModel.demoLabel == "Explore the demo")
    #expect(SignInModel.demoNote == "A sample workspace with invented banks, merchants and people. It resets every night.")
    let web = try String(contentsOf: KitRepo.url("apps/web/src/components/auth/demo-entry.tsx"), encoding: .utf8)
    #expect(web.contains(SignInModel.demoLabel), "the web's button says something else")
    #expect(web.contains(SignInModel.demoNote), "the web's line says something else")
  }

  @Test("Explore the demo signs in with no passkey offer: it is not an email sign-in")
  func signsIn() async {
    let (model, sessions) = model(mint: [ScriptedDemoMint.token("demo-hash")], auth: [DemoSignInTests.session])
    var offers = 0
    model.onEmailSignIn = { offers += 1 }
    await model.exploreDemo()
    #expect(await sessions.currentSession != nil)
    #expect(offers == 0 && model.emailSignIns == 0)
    #expect(model.demoError == nil && !model.isEnteringDemo)
  }

  @Test("from Check your email: the demo signs in and the step goes, as any other sign-in ends it")
  func fromSent() async {
    let (model, _) = model(
      mint: [ScriptedDemoMint.token("demo-hash")],
      auth: [.json(200, "{}"), DemoSignInTests.session])
    model.email = "person@example.com"
    await model.sendEmail()
    #expect(model.stage == .sent(email: "person@example.com"))
    await model.exploreDemo()
    #expect(model.stage == .enterEmail)
  }

  @Test("a cancelled demo sign-in says nothing")
  func cancelled() async {
    let (model, sessions) = model(mint: [.failure(CancellationError())], auth: [])
    await model.exploreDemo()
    #expect(model.demoError == nil && !model.isEnteringDemo)
    #expect(await sessions.currentSession == nil)
  }

  @Test("a refusal is said under the button, and Sign out clears it")
  func refused() async {
    let (model, sessions) = model(mint: [.failure(APIError.serviceUnavailable)], auth: [])
    await model.exploreDemo()
    #expect(model.demoError == AuthError.demoUnavailable.message)
    #expect(await sessions.currentSession == nil)
    model.reset()
    #expect(model.demoError == nil)
  }
}
