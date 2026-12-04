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

  func harness(_ replies: [RecordingTransport.Reply], mode: EmailSignInMode = .pkce) -> Harness {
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
    let sent = try await h.service.sendEmail(to: "person@example.com")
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
    let first = try await h.service.sendEmail(to: "person@example.com")
    clock.advance(by: 90)
    let second = try await h.service.sendEmail(to: "person@example.com")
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
    _ = try await h.service.sendEmail(to: "person@example.com")
    let url = URL(string: "nett://auth/callback?code=abc")!
    try await h.service.handle(url)
    try await h.service.handle(url)
    #expect(h.transport.requests.count == 2)
  }

  @Test("an expired link says so and keeps the verifier for the other email's link")
  func expiredLink() async throws {
    let h = harness([.json(200), .json(403, #"{"code":"otp_expired"}"#), Self.session])
    _ = try await h.service.sendEmail(to: "person@example.com")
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
    _ = try await h.service.sendEmail(to: "person@example.com")
    let url = URL(string: "nett://auth/callback?code=abc")!
    await #expect(throws: AuthError.offline) { try await h.service.handle(url) }
    try await h.service.handle(url)
    #expect(await h.sessions.state != .signedOut)
  }

  @Test("PKCE mode: a code that signs in another address is signed out and refused too")
  func pkceEmailMismatch() async throws {
    let other = RecordingTransport.Reply.json(200, GoTrueSamples.session(email: "other@example.com"))
    let h = harness([.json(200), other, .json(204)])
    _ = try await h.service.sendEmail(to: "person@example.com")
    await #expect(throws: AuthError.linkFromAnotherDevice) {
      try await h.service.handle(URL(string: "nett://auth/callback?code=abc")!)
    }
    #expect(await h.sessions.state == .signedOut)
    #expect(h.transport.requests.last?.url?.path().hasSuffix("/logout") == true)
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

  // MARK: Email code (`code` mode)

  @Test("send a code: POST /otp { email, create_user }, the address kept for its link, no verifier")
  func sendCode() async throws {
    let h = harness([.json(200, "{}")], mode: .code)
    let sent = try await h.service.sendEmail(to: " Person@Example.com ")
    #expect(sent == EmailSignInRequest(email: "Person@Example.com", pkce: nil))
    let request = try #require(h.transport.requests.first)
    #expect(request.url?.absoluteString == "https://project.supabase.test/auth/v1/otp")
    #expect(KitJSON.object(request.httpBody) == ["email": "Person@Example.com", "create_user": true])
    let pending = try await h.pending.current()
    #expect(pending == PendingPKCE(verifier: nil, email: "Person@Example.com", createdAt: clock.date))
  }

  @Test("the typed code signs in: POST /verify { type: email, email, token }, then nothing is pending")
  func codeRoundTrip() async throws {
    let h = harness([.json(200, "{}"), Self.session], mode: .code)
    _ = try await h.service.sendEmail(to: "person@example.com")
    try await h.service.verifyCode("000 000", email: "person@example.com")
    let verify = try #require(h.transport.requests.last)
    #expect(verify.url?.absoluteString == "https://project.supabase.test/auth/v1/verify")
    #expect(KitJSON.object(verify.httpBody) == ["type": "email", "email": "person@example.com", "token": "000000"])
    #expect(await h.sessions.state == .signedIn(userId: GoTrueSamples.userId, email: "person@example.com"))
    await #expect(throws: AuthError.linkFromAnotherDevice) { try await h.pending.current() }
  }

  @Test("a code brought from elsewhere (I have a code) needs nothing pending: the person typed both")
  func codeWithoutPending() async throws {
    let h = harness([Self.session], mode: .code)
    try await h.service.verifyCode("000000", email: "person@example.com")
    #expect(await h.sessions.state == .signedIn(userId: GoTrueSamples.userId, email: "person@example.com"))
  }

  @Test("a wrong code is refused; what is pending stays, and the right code still works")
  func wrongCode() async throws {
    let h = harness([.json(200, "{}"), .json(403, #"{"code":"otp_expired"}"#), Self.session], mode: .code)
    _ = try await h.service.sendEmail(to: "person@example.com")
    await #expect(throws: AuthError.codeRejected) { try await h.service.verifyCode("000001", email: "person@example.com") }
    _ = try await h.pending.current()
    try await h.service.verifyCode("000000", email: "person@example.com")
    #expect(await h.sessions.currentSession != nil)
  }

  @Test("an incomplete code or a bad address never leaves the phone")
  func codeRefusedLocally() async {
    let h = harness([], mode: .code)
    await #expect(throws: AuthError.incompleteCode) { try await h.service.verifyCode("12345", email: "person@example.com") }
    await #expect(throws: AuthError.invalidEmail) { try await h.service.verifyCode("000000", email: "person") }
    #expect(h.transport.requests.isEmpty)
  }

  @Test("signed in, a code never signs in again: no request, the session unchanged")
  func codeWhileSignedIn() async throws {
    let h = harness([Self.session], mode: .code)
    try await h.sessions.signIn(Self.mine(clock))
    await #expect(throws: AuthError.alreadySignedIn) { try await h.service.verifyCode("000000", email: "person@example.com") }
    #expect(h.transport.requests.isEmpty)
    #expect(await h.sessions.currentSession?.userId == "me")
  }

  @Test("a code that signs in another address: that session is signed out at once, never stored")
  func codeEmailMismatch() async throws {
    let other = RecordingTransport.Reply.json(200, GoTrueSamples.session(access: "other-access", email: "other@example.com"))
    let h = harness([other, .json(204)], mode: .code)
    await #expect(throws: AuthError.invalidResponse) { try await h.service.verifyCode("000000", email: "person@example.com") }
    #expect(await h.sessions.state == .signedOut)
    #expect(h.store.saves == 0)
    let logout = try #require(h.transport.requests.last)
    #expect(logout.url?.path().hasSuffix("/logout") == true)
    #expect(logout.value(forHTTPHeaderField: "Authorization") == "Bearer other-access")
  }

  // MARK: The email's link (`code` mode): every guard from the security review

  static let link = URL(string: "https://nettledger.com/auth/confirm?token_hash=h1&type=email&via=app")!
  static let oldHostLink = URL(string: "https://nett-ledger.vercel.app/auth/confirm?token_hash=h1&type=email&via=app")!

  static func mine(_ clock: TestClock) -> AuthSession {
    AuthSession(
      accessToken: "mine", refreshToken: "mine-r", expiresAt: clock.unixSeconds + 3600, userId: "me",
      email: "me@example.com")
  }

  @Test(
    "a good link on either host: POST /verify { type: email, token_hash }, signed in once, then spent",
    arguments: [SignInServiceTests.link, SignInServiceTests.oldHostLink])
  func linkRoundTrip(link: URL) async throws {
    let h = harness([.json(200, "{}"), Self.session], mode: .code)
    _ = try await h.service.sendEmail(to: "Person@Example.com")
    try await h.service.handle(link)
    let verify = try #require(h.transport.requests.last)
    #expect(verify.url?.absoluteString == "https://project.supabase.test/auth/v1/verify")
    #expect(KitJSON.object(verify.httpBody) == ["type": "email", "token_hash": "h1"])
    #expect(await h.sessions.state == .signedIn(userId: GoTrueSamples.userId, email: "person@example.com"))
    await #expect(throws: AuthError.linkFromAnotherDevice) { try await h.pending.current() }
  }

  @Test("guard: a link with nothing pending on this iPhone is refused before any request")
  func linkWithoutPending() async {
    let h = harness([Self.session], mode: .code)
    await #expect(throws: AuthError.linkFromAnotherDevice) { try await h.service.handle(Self.link) }
    #expect(h.transport.requests.isEmpty)
    #expect(await h.sessions.state == .signedOut)
  }

  @Test("guard: a link for someone else's address is signed out at once, never stored; ours stays pending")
  func linkEmailMismatch() async throws {
    let attacker = RecordingTransport.Reply.json(
      200, GoTrueSamples.session(access: "attacker-access", email: "attacker@example.com"))
    let h = harness([.json(200, "{}"), attacker, .json(204), Self.session], mode: .code)
    _ = try await h.service.sendEmail(to: "person@example.com")
    await #expect(throws: AuthError.linkFromAnotherDevice) { try await h.service.handle(Self.link) }
    #expect(await h.sessions.state == .signedOut)
    #expect(h.store.saves == 0)
    let logout = try #require(h.transport.requests.last)
    #expect(logout.url?.path().hasSuffix("/logout") == true)
    #expect(logout.value(forHTTPHeaderField: "Authorization") == "Bearer attacker-access")
    // The person's own link still works.
    try await h.service.handle(URL(string: "https://nettledger.com/auth/confirm?token_hash=h2&type=email&via=app")!)
    #expect(await h.sessions.state == .signedIn(userId: GoTrueSamples.userId, email: "person@example.com"))
  }

  @Test("guard: signed in, no link completes in either mode: a link never switches accounts")
  func linkWhileSignedIn() async throws {
    for (mode, link) in [(EmailSignInMode.pkce, URL(string: "nett://auth/callback?code=abc")!), (.code, Self.link)] {
      let h = harness([.json(200, "{}"), Self.session], mode: mode)
      _ = try await h.service.sendEmail(to: "person@example.com")
      try await h.sessions.signIn(Self.mine(clock))
      await #expect(throws: AuthError.alreadySignedIn) { try await h.service.handle(link) }
      #expect(h.transport.requests.count == 1)
      #expect(await h.sessions.currentSession?.userId == "me")
    }
  }

  @Test("guard: an expired or used link says so; the code from the same email still works")
  func linkExpired() async throws {
    let h = harness(
      [.json(200, "{}"), .json(403, #"{"code":"otp_expired","message":"Email link is invalid or has expired"}"#), Self.session],
      mode: .code)
    _ = try await h.service.sendEmail(to: "person@example.com")
    await #expect(throws: AuthError.linkExpired) { try await h.service.handle(Self.link) }
    #expect(await h.sessions.state == .signedOut)
    _ = try await h.pending.current()
    try await h.service.verifyCode("000000", email: "person@example.com")
    #expect(await h.sessions.currentSession != nil)
  }

  @Test("guard: what is pending lasts 15 minutes; after that a link is refused before any request")
  func linkAfterPendingExpired() async throws {
    let h = harness([.json(200, "{}"), Self.session], mode: .code)
    _ = try await h.service.sendEmail(to: "person@example.com")
    clock.advance(by: PendingPKCEStore.lifetime + 1)
    await #expect(throws: AuthError.linkFromAnotherDevice) { try await h.service.handle(Self.link) }
    #expect(h.transport.requests.count == 1)
  }

  @Test(
    "guard: another email's link (recovery, invite, email change) is refused with no request and no session",
    arguments: ["recovery", "invite", "email_change", "magiclink"])
  func otherEmailLinks(type: String) async throws {
    for mode in EmailSignInMode.allCases {
      let h = harness([.json(200, "{}"), Self.session], mode: mode)
      _ = try await h.service.sendEmail(to: "person@example.com")
      let url = try #require(URL(string: "https://nettledger.com/auth/confirm?token_hash=h1&type=\(type)&via=app"))
      #expect(h.service.isSignInLink(url), "said in words, not routed elsewhere")
      await #expect(throws: AuthError.linkNotForSignIn) { try await h.service.handle(url) }
      #expect(h.transport.requests.count == 1)
      #expect(await h.sessions.state == .signedOut)
      _ = try await h.pending.current()
    }
  }

  @Test(
    "guard: a sign-in link without via=app (asked for on the web) is refused with no request and no session",
    arguments: [
      "https://nettledger.com/auth/confirm?token_hash=h1&type=email",
      "https://nett-ledger.vercel.app/auth/confirm?token_hash=h1&type=email",
      "https://nettledger.com/auth/confirm?token_hash=h1&type=email&via=web",
    ])
  func webLinks(link: String) async throws {
    for mode in EmailSignInMode.allCases {
      let h = harness([.json(200, "{}"), Self.session], mode: mode)
      _ = try await h.service.sendEmail(to: "person@example.com")
      let url = try #require(URL(string: link))
      #expect(h.service.isSignInLink(url), "said in words, not routed elsewhere")
      await #expect(throws: AuthError.linkForWeb) { try await h.service.handle(url) }
      #expect(h.transport.requests.count == 1)
      #expect(await h.sessions.state == .signedOut)
      _ = try await h.pending.current()
    }
  }

  @Test("guard: pkce mode refuses the email's link before any request, even with a link pending")
  func linkInPKCEMode() async throws {
    let h = harness([.json(200)], mode: .pkce)
    _ = try await h.service.sendEmail(to: "person@example.com")
    await #expect(throws: AuthError.linkFromAnotherDevice) { try await h.service.handle(Self.link) }
    #expect(h.transport.requests.count == 1)
    #expect(await h.sessions.state == .signedOut)
  }

  @Test("guard: code mode refuses a nett://auth/callback code before any request")
  func pkceCodeInCodeMode() async throws {
    let h = harness([.json(200, "{}")], mode: .code)
    _ = try await h.service.sendEmail(to: "person@example.com")
    await #expect(throws: AuthError.linkFromAnotherDevice) {
      try await h.service.handle(URL(string: "nett://auth/callback?code=abc")!)
    }
    #expect(h.transport.requests.count == 1)
  }

  @Test("the email's link opened twice signs in once and does not show an error")
  func duplicateLink() async throws {
    let h = harness([.json(200, "{}"), Self.session], mode: .code)
    _ = try await h.service.sendEmail(to: "person@example.com")
    try await h.service.handle(Self.link)
    try await h.service.handle(Self.link)
    #expect(h.transport.requests.count == 2)
  }

  @Test("after a code sign-in, the link from the same email cannot sign in again")
  func linkAfterCode() async throws {
    let h = harness([.json(200, "{}"), Self.session], mode: .code)
    _ = try await h.service.sendEmail(to: "person@example.com")
    try await h.service.verifyCode("000000", email: "person@example.com")
    await #expect(throws: AuthError.alreadySignedIn) { try await h.service.handle(Self.link) }
    #expect(h.transport.requests.count == 2)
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

  @Test("a Keychain that refuses the session is a plain storage error, for a link or a code")
  func storageFailure() async throws {
    let h = harness([.json(200, "{}"), Self.session, Self.session], mode: .code)
    _ = try await h.service.sendEmail(to: "person@example.com")
    h.store.failSaves(true)
    await #expect(throws: AuthError.storageFailed) { try await h.service.handle(Self.link) }
    await #expect(throws: AuthError.storageFailed) { try await h.service.verifyCode("000000", email: "person@example.com") }
  }
}
