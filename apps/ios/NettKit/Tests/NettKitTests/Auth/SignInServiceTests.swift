import Foundation
import Testing

@testable import NettKit

@Suite("Auth: sign-in flows")
struct SignInServiceTests {
  let clock = TestClock()

  struct Harness {
    let service: SignInService
    let sessions: SessionManager
    let pending: PendingPKCEStore
    let transport: RecordingTransport
    let store: MemorySessionStore
  }

  func harness(_ replies: [RecordingTransport.Reply], mode: EmailLinkMode = .pkce) -> Harness {
    let transport = RecordingTransport(replies)
    let client = GoTrueClient(config: testConfig, transport: transport, now: clock.now)
    let store = MemorySessionStore()
    let sessions = SessionManager(refresher: client, store: store, now: clock.now)
    let pending = PendingPKCEStore(keychain: InMemoryKeychain(), now: clock.now)
    let service = SignInService(client: client, sessions: sessions, pending: pending, mode: mode)
    return Harness(service: service, sessions: sessions, pending: pending, transport: transport, store: store)
  }

  static let session = RecordingTransport.Reply.json(200, GoTrueSamples.session())

  @Test("send a link, open it on this iPhone: signed in with the kept verifier, then it is spent")
  func pkceRoundTrip() async throws {
    let h = harness([.json(200), Self.session])
    let sent = try await h.service.sendEmailLink(to: "person@example.com")
    let verifier = try #require(sent.pkce?.verifier)
    let handled = try await h.service.handle(URL(string: "nett://auth/callback?code=abc-123")!)
    #expect(handled)
    let exchange = try #require(h.transport.requests.last)
    #expect(KitJSON.object(exchange.httpBody) == ["auth_code": "abc-123", "code_verifier": verifier])
    #expect(await h.sessions.state == .signedIn(userId: GoTrueSamples.userId, email: "person@example.com"))
    await #expect(throws: AuthError.linkFromAnotherDevice) { try await h.pending.current() }
  }

  @Test("a resend within 15 minutes reuses the challenge, so either email's link works")
  func resendReusesChallenge() async throws {
    let h = harness([.json(200), .json(200)])
    let first = try await h.service.sendEmailLink(to: "person@example.com")
    clock.advance(by: 90)
    let second = try await h.service.sendEmailLink(to: "person@example.com")
    #expect(first.pkce == second.pkce)
    let challenges = h.transport.requests.map { KitJSON.object($0.httpBody)?["code_challenge"] as? String }
    #expect(challenges[0] == challenges[1])
  }

  @Test("a code with nothing pending is refused before any request")
  func codeFromElsewhere() async {
    let h = harness([])
    await #expect(throws: AuthError.linkFromAnotherDevice) {
      try await h.service.handle(URL(string: "nett://auth/callback?code=abc")!)
    }
    #expect(h.transport.requests.isEmpty)
  }

  @Test("the same link opened twice signs in once and does not show an error")
  func duplicateOpen() async throws {
    let h = harness([.json(200), Self.session])
    _ = try await h.service.sendEmailLink(to: "person@example.com")
    let url = URL(string: "nett://auth/callback?code=abc")!
    try await h.service.handle(url)
    try await h.service.handle(url)
    #expect(h.transport.requests.count == 2)
  }

  @Test("an expired link says so and keeps the verifier for the other email's link")
  func expiredLink() async throws {
    let h = harness([.json(200), .json(403, #"{"code":"otp_expired"}"#), Self.session])
    _ = try await h.service.sendEmailLink(to: "person@example.com")
    await #expect(throws: AuthError.linkExpired) {
      try await h.service.handle(URL(string: "nett://auth/callback?code=old")!)
    }
    _ = try await h.pending.current()
    try await h.service.handle(URL(string: "nett://auth/callback?code=new")!)
    #expect(await h.sessions.state != .signedOut)
  }

  @Test("offline while finishing: the same link can be tried again")
  func offlineRetry() async throws {
    let h = harness([.json(200), .failure(.offline), Self.session])
    _ = try await h.service.sendEmailLink(to: "person@example.com")
    let url = URL(string: "nett://auth/callback?code=abc")!
    await #expect(throws: AuthError.offline) { try await h.service.handle(url) }
    try await h.service.handle(url)
    #expect(await h.sessions.state != .signedOut)
  }

  static let hashLink = URL(string: "https://nett-ledger.vercel.app/auth/app/confirm?token_hash=h1&type=magiclink")!

  @Test("PKCE mode refuses a token-hash link before any request, even with a link pending")
  func tokenHashInPKCEMode() async throws {
    let h = harness([.json(200)], mode: .pkce)
    _ = try await h.service.sendEmailLink(to: "person@example.com")
    await #expect(throws: AuthError.linkFromAnotherDevice) { try await h.service.handle(Self.hashLink) }
    #expect(h.transport.requests.count == 1)
    #expect(await h.sessions.state == .signedOut)
  }

  @Test("token-hash mode refuses a code link before any request")
  func codeInTokenHashMode() async throws {
    let h = harness([.json(200)], mode: .tokenHash)
    _ = try await h.service.sendEmailLink(to: "person@example.com")
    await #expect(throws: AuthError.linkFromAnotherDevice) {
      try await h.service.handle(URL(string: "nett://auth/callback?code=abc")!)
    }
    #expect(h.transport.requests.count == 1)
  }

  @Test("token-hash mode sends to the universal link and keeps the address, with no verifier")
  func tokenHashMode() async throws {
    let h = harness([.json(200)], mode: .tokenHash)
    let sent = try await h.service.sendEmailLink(to: "person@example.com")
    #expect(sent.pkce == nil)
    #expect(h.transport.requests.first?.url?.query?.contains("auth%2Fapp%2Fconfirm") == true)
    let pending = try await h.pending.current()
    #expect(pending.verifier == nil && pending.email == "person@example.com")
    #expect(await h.pending.reusable(for: "person@example.com") == nil)
  }

  @Test("token-hash mode: this iPhone's link signs in once, then it is spent")
  func tokenHashRoundTrip() async throws {
    let h = harness([.json(200), Self.session], mode: .tokenHash)
    _ = try await h.service.sendEmailLink(to: "Person@Example.com")
    try await h.service.handle(Self.hashLink)
    #expect(KitJSON.object(h.transport.requests.last?.httpBody) == ["type": "magiclink", "token_hash": "h1"])
    #expect(await h.sessions.state == .signedIn(userId: GoTrueSamples.userId, email: "person@example.com"))
    await #expect(throws: AuthError.linkFromAnotherDevice) { try await h.pending.current() }
  }

  @Test("token-hash mode: a link with nothing pending is refused before any request")
  func tokenHashWithoutPending() async {
    let h = harness([Self.session], mode: .tokenHash)
    await #expect(throws: AuthError.linkFromAnotherDevice) { try await h.service.handle(Self.hashLink) }
    #expect(h.transport.requests.isEmpty)
    #expect(await h.sessions.state == .signedOut)
  }

  @Test("token-hash mode: a pending link expires after 15 minutes")
  func tokenHashExpired() async throws {
    let h = harness([.json(200), Self.session], mode: .tokenHash)
    _ = try await h.service.sendEmailLink(to: "person@example.com")
    clock.advance(by: PendingPKCEStore.lifetime + 1)
    await #expect(throws: AuthError.linkFromAnotherDevice) { try await h.service.handle(Self.hashLink) }
    #expect(h.transport.requests.count == 1)
  }

  @Test("someone else's link: their session is signed out at once, never stored; ours stays pending")
  func emailMismatch() async throws {
    let attacker = RecordingTransport.Reply.json(
      200, GoTrueSamples.session(access: "attacker-access", email: "attacker@example.com"))
    let h = harness([.json(200), attacker, .json(204), Self.session], mode: .tokenHash)
    _ = try await h.service.sendEmailLink(to: "person@example.com")
    await #expect(throws: AuthError.linkFromAnotherDevice) { try await h.service.handle(Self.hashLink) }
    #expect(await h.sessions.state == .signedOut)
    #expect(h.store.saves == 0)
    let logout = try #require(h.transport.requests.last)
    #expect(logout.url?.path().hasSuffix("/logout") == true)
    #expect(logout.value(forHTTPHeaderField: "Authorization") == "Bearer attacker-access")
    // The person's own link still works.
    try await h.service.handle(URL(string: "https://nett-ledger.vercel.app/auth/app/confirm?token_hash=h2&type=magiclink")!)
    #expect(await h.sessions.state == .signedIn(userId: GoTrueSamples.userId, email: "person@example.com"))
  }

  @Test("PKCE mode: a code that signs in another address is signed out and refused too")
  func pkceEmailMismatch() async throws {
    let other = RecordingTransport.Reply.json(200, GoTrueSamples.session(email: "other@example.com"))
    let h = harness([.json(200), other, .json(204)])
    _ = try await h.service.sendEmailLink(to: "person@example.com")
    await #expect(throws: AuthError.linkFromAnotherDevice) {
      try await h.service.handle(URL(string: "nett://auth/callback?code=abc")!)
    }
    #expect(await h.sessions.state == .signedOut)
    #expect(h.transport.requests.last?.url?.path().hasSuffix("/logout") == true)
  }

  @Test("signed in, no email link completes: a link never switches accounts")
  func linkWhileSignedIn() async throws {
    for mode in [EmailLinkMode.pkce, .tokenHash] {
      let h = harness([.json(200), Self.session], mode: mode)
      _ = try await h.service.sendEmailLink(to: "person@example.com")
      try await h.sessions.signIn(
        AuthSession(
          accessToken: "mine", refreshToken: "mine-r", expiresAt: clock.unixSeconds + 3600, userId: "me",
          email: "me@example.com"))
      let link = mode == .pkce ? URL(string: "nett://auth/callback?code=abc")! : Self.hashLink
      await #expect(throws: AuthError.alreadySignedIn) { try await h.service.handle(link) }
      #expect(h.transport.requests.count == 1)
      #expect(await h.sessions.currentSession?.userId == "me")
    }
  }

  @Test("an error redirect is an error, other URLs are not ours")
  func otherURLs() async throws {
    let h = harness([])
    await #expect(throws: AuthError.linkExpired) {
      try await h.service.handle(URL(string: "nett://auth/callback#error=access_denied&error_code=otp_expired")!)
    }
    #expect(try await h.service.handle(URL(string: "nett://open/questions?q=1")!) == false)
    #expect(h.transport.requests.isEmpty)
  }

  @Test("a passkey assertion becomes the session")
  func passkey() async throws {
    let options = String(decoding: try KitRepo.fixture("auth/passkey-authentication-options.json"), as: UTF8.self)
    let h = harness([.json(200, options), Self.session])
    let challenge = try await h.service.passkeyOptions()
    try await h.service.completePasskey(
      challengeId: challenge.challengeId,
      assertion: PasskeyAssertion(
        credentialId: Data([1]), clientDataJSON: Data([2]), authenticatorData: Data([3]), signature: Data([4]),
        userHandle: nil))
    #expect(await h.sessions.state == .signedIn(userId: GoTrueSamples.userId, email: "person@example.com"))
  }

  @Test("a Keychain that refuses the session is a plain storage error")
  func storageFailure() async throws {
    let h = harness([.json(200), Self.session], mode: .tokenHash)
    _ = try await h.service.sendEmailLink(to: "person@example.com")
    h.store.failSaves(true)
    await #expect(throws: AuthError.storageFailed) { try await h.service.handle(Self.hashLink) }
  }
}
