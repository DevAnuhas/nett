import Foundation
import Testing

@testable import NettKit

/// The sign-in flows with GoTrue's recorded shapes (v2.199 on the local stack, 4 Dec 2026,
/// docs/ios/EMAIL-SIGN-IN-PROOF.md): `/otp` answers `200 {}`; a refused code `403 otp_expired`
/// "Token has expired or is invalid"; a used or wrong token hash `403 otp_expired` "Email link is
/// invalid or has expired". There is no mode: one send, both link shapes, every guard on each.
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

  func harness(_ replies: [RecordingTransport.Reply]) -> Harness {
    harness(transport: RecordingTransport(replies))
  }

  func harness(transport: RecordingTransport) -> Harness {
    let client = GoTrueClient(config: testConfig, transport: transport, now: clock.now)
    let store = MemorySessionStore()
    let sessions = SessionManager(refresher: client, store: store, now: clock.now)
    let pending = PendingPKCEStore(keychain: InMemoryKeychain(), now: clock.now)
    let service = SignInService(client: client, sessions: sessions, pending: pending)
    return Harness(service: service, sessions: sessions, pending: pending, transport: transport, store: store)
  }

  static let sent = RecordingTransport.Reply.json(200, "{}")
  static let session = RecordingTransport.Reply.json(200, GoTrueSamples.session())
  static let codeRefused = RecordingTransport.Reply.json(
    403, #"{"code":"otp_expired","message":"Token has expired or is invalid"}"#)
  static let linkRefused = RecordingTransport.Reply.json(
    403, #"{"code":"otp_expired","message":"Email link is invalid or has expired"}"#)

  /// GoTrue refusing a used or expired link, as each shape meets it: the code exchange answers 404
  /// `flow_state_not_found`, the token-hash verify 403 `otp_expired`.
  static func refused(_ shape: Shape) -> RecordingTransport.Reply {
    shape == .pkceCallback
      ? .json(404, #"{"code":"flow_state_not_found","message":"invalid flow state"}"#)
      : linkRefused
  }

  /// The two shapes a sign-in email's link comes back in, both always handled.
  enum Shape: String, CaseIterable, CustomTestStringConvertible {
    /// Today: Supabase's link, verified in Safari, handed to the app.
    case pkceCallback
    /// After the cutover: the branded template's universal link, on the new domain.
    case universalLink
    /// The same on the Vercel host (emails sent before the domain moved).
    case universalLinkOldHost

    var testDescription: String { rawValue }

    func url(_ token: String = "t1") -> URL {
      switch self {
      case .pkceCallback: URL(string: "nett://auth/callback?code=\(token)")!
      case .universalLink: URL(string: "https://nettledger.com/auth/confirm?token_hash=\(token)&type=email&via=app")!
      case .universalLinkOldHost:
        URL(string: "https://nett-ledger.vercel.app/auth/confirm?token_hash=\(token)&type=email&via=app")!
      }
    }
  }

  static func mine(_ clock: TestClock) -> AuthSession {
    AuthSession(
      accessToken: "mine", refreshToken: "mine-r", expiresAt: clock.unixSeconds + 3600, userId: "me",
      email: "me@example.com")
  }

  // MARK: The one send

  @Test("every send is the one PKCE request to nett://auth/callback, and its verifier is kept")
  func send() async throws {
    let h = harness([Self.sent])
    let sent = try await h.service.sendEmail(to: " Person@Example.com ")
    #expect(sent.email == "Person@Example.com")
    let request = try #require(h.transport.requests.first)
    #expect(
      request.url?.absoluteString == "https://project.supabase.test/auth/v1/otp?redirect_to=nett%3A%2F%2Fauth%2Fcallback")
    #expect(
      KitJSON.object(request.httpBody)
        == [
          "email": "Person@Example.com", "create_user": true, "code_challenge": sent.pkce.challenge,
          "code_challenge_method": "s256",
        ])
    let pending = try await h.pending.current()
    #expect(pending == PendingPKCE(verifier: sent.pkce.verifier, email: "Person@Example.com", createdAt: clock.date))
  }

  @Test("a resend within 15 minutes reuses the challenge, so either email's link works")
  func resendReusesChallenge() async throws {
    let h = harness([Self.sent, Self.sent])
    let first = try await h.service.sendEmail(to: "person@example.com")
    clock.advance(by: 90)
    let second = try await h.service.sendEmail(to: "person@example.com")
    #expect(first.pkce == second.pkce)
    let challenges = h.transport.requests.map { KitJSON.object($0.httpBody)?["code_challenge"] as? String }
    #expect(challenges[0] == challenges[1])
    let redirects = h.transport.requests.map { $0.url?.query() }
    #expect(redirects == ["redirect_to=nett%3A%2F%2Fauth%2Fcallback", "redirect_to=nett%3A%2F%2Fauth%2Fcallback"])
  }

  @Test("another address, or a resend after 15 minutes, gets a fresh challenge")
  func freshChallenge() async throws {
    let h = harness([Self.sent, Self.sent, Self.sent])
    let first = try await h.service.sendEmail(to: "person@example.com")
    let other = try await h.service.sendEmail(to: "other@example.com")
    #expect(first.pkce != other.pkce)
    clock.advance(by: PendingPKCEStore.lifetime + 1)
    let later = try await h.service.sendEmail(to: "other@example.com")
    #expect(later.pkce != other.pkce)
  }

  // MARK: Both link shapes: a good link

  @Test("today's link: the code is exchanged with the kept verifier, signed in once, then spent")
  func pkceRoundTrip() async throws {
    let h = harness([Self.sent, Self.session])
    let sent = try await h.service.sendEmail(to: "person@example.com")
    #expect(try await h.service.handle(Shape.pkceCallback.url("abc-123")))
    let exchange = try #require(h.transport.requests.last)
    #expect(exchange.url?.absoluteString == "https://project.supabase.test/auth/v1/token?grant_type=pkce")
    #expect(KitJSON.object(exchange.httpBody) == ["auth_code": "abc-123", "code_verifier": sent.pkce.verifier])
    #expect(await h.sessions.state == .signedIn(userId: GoTrueSamples.userId, email: "person@example.com"))
    await #expect(throws: AuthError.linkFromAnotherDevice) { try await h.pending.current() }
  }

  @Test(
    "the branded link on either host: POST /verify { type: email, token_hash } as the link carries it, then spent",
    arguments: [Shape.universalLink, .universalLinkOldHost])
  func universalRoundTrip(shape: Shape) async throws {
    let hash = "pkce_" + String(repeating: "0a1b2c3d", count: 7)
    let h = harness([Self.sent, Self.session])
    _ = try await h.service.sendEmail(to: "Person@Example.com")
    #expect(try await h.service.handle(shape.url(hash)))
    let verify = try #require(h.transport.requests.last)
    #expect(verify.url?.absoluteString == "https://project.supabase.test/auth/v1/verify")
    #expect(KitJSON.object(verify.httpBody) == ["type": "email", "token_hash": hash])
    #expect(await h.sessions.state == .signedIn(userId: GoTrueSamples.userId, email: "person@example.com"))
    await #expect(throws: AuthError.linkFromAnotherDevice) { try await h.pending.current() }
  }

  // MARK: Both link shapes: every guard

  @Test("guard: nothing pending on this iPhone: refused before any request", arguments: Shape.allCases)
  func noPending(shape: Shape) async {
    let h = harness([Self.session])
    await #expect(throws: AuthError.linkFromAnotherDevice) { try await h.service.handle(shape.url()) }
    #expect(h.transport.requests.isEmpty)
    #expect(await h.sessions.state == .signedOut)
  }

  @Test(
    "guard: a link that signs in another address is signed out at once, never stored; ours stays pending",
    arguments: Shape.allCases)
  func wrongEmail(shape: Shape) async throws {
    let attacker = RecordingTransport.Reply.json(
      200, GoTrueSamples.session(access: "attacker-access", email: "attacker@example.com"))
    let h = harness([Self.sent, attacker, .json(204), Self.session])
    _ = try await h.service.sendEmail(to: "person@example.com")
    await #expect(throws: AuthError.linkFromAnotherDevice) { try await h.service.handle(shape.url("t1")) }
    #expect(await h.sessions.state == .signedOut)
    #expect(h.store.saves == 0)
    let logout = try #require(h.transport.requests.last)
    #expect(logout.url?.path().hasSuffix("/logout") == true)
    #expect(logout.value(forHTTPHeaderField: "Authorization") == "Bearer attacker-access")
    // The person's own link still works.
    try await h.service.handle(shape.url("t2"))
    #expect(await h.sessions.state == .signedIn(userId: GoTrueSamples.userId, email: "person@example.com"))
  }

  @Test("guard: signed in, no link completes: a link never switches accounts", arguments: Shape.allCases)
  func signedIn(shape: Shape) async throws {
    let h = harness([Self.sent, Self.session])
    _ = try await h.service.sendEmail(to: "person@example.com")
    try await h.sessions.signIn(Self.mine(clock))
    await #expect(throws: AuthError.alreadySignedIn) { try await h.service.handle(shape.url()) }
    #expect(h.transport.requests.count == 1)
    #expect(await h.sessions.currentSession?.userId == "me")
  }

  @Test(
    "guard: an expired or used link says so; the same email's code (or other link) still works",
    arguments: Shape.allCases)
  func expiredLink(shape: Shape) async throws {
    let h = harness([Self.sent, Self.refused(shape), Self.session])
    _ = try await h.service.sendEmail(to: "person@example.com")
    await #expect(throws: AuthError.linkExpired) { try await h.service.handle(shape.url("old")) }
    #expect(await h.sessions.state == .signedOut)
    _ = try await h.pending.current()
    try await h.service.verifyCode("000000", email: "person@example.com")
    #expect(await h.sessions.currentSession != nil)
  }

  @Test(
    "guard: what is pending lasts 15 minutes; after that a link is refused as expired, before any request",
    arguments: Shape.allCases)
  func pendingExpired(shape: Shape) async throws {
    let h = harness([Self.sent, Self.session])
    _ = try await h.service.sendEmail(to: "person@example.com")
    clock.advance(by: PendingPKCEStore.lifetime + 1)
    await #expect(throws: AuthError.linkExpired) { try await h.service.handle(shape.url()) }
    await #expect(throws: AuthError.linkExpired, "the same link again says the same") {
      try await h.service.handle(shape.url())
    }
    #expect(h.transport.requests.count == 1)
    #expect(await h.sessions.state == .signedOut)
  }

  @Test("the email this iPhone waits on: its address and time, never the verifier; none once done or late")
  func sentEmail() async throws {
    let h = harness([Self.sent, Self.session])
    #expect(await h.service.sentEmail() == nil)
    _ = try await h.service.sendEmail(to: "Person@Example.com")
    let sentAt = clock.date
    clock.advance(by: 30)
    #expect(await h.service.sentEmail() == SentEmail(email: "Person@Example.com", sentAt: sentAt))
    try await h.service.verifyCode("000000", email: "person@example.com")
    #expect(await h.service.sentEmail() == nil, "spent by the sign-in")

    let late = harness([Self.sent])
    _ = try await late.service.sendEmail(to: "person@example.com")
    clock.advance(by: PendingPKCEStore.lifetime + 1)
    #expect(await late.service.sentEmail() == nil)
  }

  @Test("guard: a code link against an item without a verifier (an earlier build's) is refused before any request")
  func noVerifier() async throws {
    let keychain = InMemoryKeychain()
    let item = PendingPKCE(verifier: nil, email: "person@example.com", createdAt: clock.date)
    try keychain.set(try JSONEncoder().encode(item), for: KeychainItems.pendingPKCEAccount)
    let transport = RecordingTransport([Self.session, Self.session])
    let client = GoTrueClient(config: testConfig, transport: transport, now: clock.now)
    let sessions = SessionManager(refresher: client, store: MemorySessionStore(), now: clock.now)
    let service = SignInService(
      client: client, sessions: sessions, pending: PendingPKCEStore(keychain: keychain, now: clock.now))
    await #expect(throws: AuthError.linkFromAnotherDevice) { try await service.handle(Shape.pkceCallback.url()) }
    #expect(transport.requests.isEmpty)
    try await service.handle(Shape.universalLink.url())
    #expect(await sessions.state != .signedOut, "the token-hash link needs no verifier")
  }

  @Test("the same link opened twice signs in once and does not show an error", arguments: Shape.allCases)
  func duplicateOpen(shape: Shape) async throws {
    let h = harness([Self.sent, Self.session])
    _ = try await h.service.sendEmail(to: "person@example.com")
    try await h.service.handle(shape.url())
    try await h.service.handle(shape.url())
    #expect(h.transport.requests.count == 2)
  }

  /// How GoTrue answers the link a race is about.
  enum Finish: String, CaseIterable, CustomTestStringConvertible {
    case signsIn, refused
    var testDescription: String { rawValue }
    func reply(_ shape: Shape) -> RecordingTransport.Reply {
      self == .signsIn ? SignInServiceTests.session : SignInServiceTests.refused(shape)
    }
    /// What every open of the link ends with: nil when it signed in.
    var outcome: AuthError? { self == .signsIn ? nil : .linkExpired }
  }

  @Test(
    "the same link opened again while the first is finishing waits for it and shares its outcome",
    arguments: Shape.allCases, Finish.allCases)
  func duplicateWhileFinishing(shape: Shape, finish: Finish) async throws {
    let gate = TestGate()
    let transport = RecordingTransport { request in
      // The send answers at once; GoTrue's answer to the link waits until both opens are in.
      if request.url?.lastPathComponent == "otp" { return Self.sent }
      await gate.wait()
      return finish.reply(shape)
    }
    let h = harness(transport: transport)
    _ = try await h.service.sendEmail(to: "person@example.com")
    let outcomes = await withTaskGroup(of: AuthError?.self) { group in
      for _ in 0..<2 {
        group.addTask {
          do throws(AuthError) {
            try await h.service.handle(shape.url())
            return nil
          } catch {
            return error
          }
        }
      }
      while await h.service.linkWaiters < 2 { await Task.yield() }
      await gate.open()
      return await group.reduce(into: [AuthError?]()) { $0.append($1) }
    }
    #expect(outcomes == [finish.outcome, finish.outcome], "neither open reports a sign-in that has not happened")
    #expect(transport.requests.count == 2, "the send and one answer to the link, never a second request")
    #expect(await h.service.linkWaiters == 0)
    #expect((await h.sessions.state != .signedOut) == (finish == .signsIn))
  }

  @Test(
    "a link that signed someone in, opened while another person is signed in, is refused: never a switch",
    arguments: Shape.allCases)
  func usedLinkOtherPerson(shape: Shape) async throws {
    let h = harness([Self.sent, Self.session, .empty(204)])
    _ = try await h.service.sendEmail(to: "person@example.com")
    try await h.service.handle(shape.url())
    await h.sessions.signOut()
    try await h.sessions.signIn(Self.mine(clock))
    await #expect(throws: AuthError.alreadySignedIn) { try await h.service.handle(shape.url()) }
    #expect(await h.sessions.currentSession?.userId == "me")
  }

  @Test(
    "a link and a typed code finishing at once: the first session stays, the other is ended at GoTrue",
    arguments: [true, false])
  func linkAndCodeAtOnce(samePerson: Bool) async throws {
    let gate = TestGate()
    let byLink = GoTrueSamples.session(access: "by-link", refresh: "r-link")
    let byCode = GoTrueSamples.session(
      access: "by-code", refresh: "r-code", user: samePerson ? GoTrueSamples.userId : "00000000-0000-4000-8000-000000000002")
    let transport = RecordingTransport { request in
      switch request.url?.lastPathComponent {
      case "otp": return Self.sent
      case "logout": return .empty(204)
      default:
        // Both answers wait until both checks are in flight, so both pass "nobody signed in".
        await gate.wait()
        let typed = KitJSON.object(request.httpBody)?["token"] != nil
        return .json(200, typed ? byCode : byLink)
      }
    }
    let h = harness(transport: transport)
    _ = try await h.service.sendEmail(to: "person@example.com")
    let outcomes = await withTaskGroup(of: AuthError?.self) { group in
      group.addTask {
        do throws(AuthError) {
          try await h.service.handle(Shape.universalLink.url())
          return nil
        } catch {
          return error
        }
      }
      group.addTask {
        do throws(AuthError) {
          try await h.service.verifyCode("123456", email: "person@example.com")
          return nil
        } catch {
          return error
        }
      }
      while transport.requests.count < 3 { await Task.yield() }
      await gate.open()
      return await group.reduce(into: [AuthError?]()) { $0.append($1) }
    }
    let kept = try #require(await h.sessions.currentSession?.accessToken)
    let ended = transport.requests.filter { $0.url?.lastPathComponent == "logout" }
      .compactMap { $0.value(forHTTPHeaderField: "Authorization") }
    #expect(["by-link", "by-code"].contains(kept))
    #expect(ended == ["Bearer \(kept == "by-link" ? "by-code" : "by-link")"], "the other session is never left alive")
    #expect(h.store.session?.accessToken == kept)
    #expect(outcomes.compactMap { $0 } == (samePerson ? [] : [.alreadySignedIn]))
  }

  @Test("a session the Keychain refuses is ended at GoTrue, never left alive unstored")
  func storageRefusedEndsSession() async throws {
    let h = harness([Self.sent, Self.session, .empty(204)])
    h.store.failSaves(true)
    _ = try await h.service.sendEmail(to: "person@example.com")
    await #expect(throws: AuthError.storageFailed) { try await h.service.handle(Shape.universalLink.url()) }
    #expect(h.transport.requests.last?.url?.lastPathComponent == "logout")
    #expect(h.transport.requests.last?.value(forHTTPHeaderField: "Authorization") == "Bearer access-1")
    #expect(await h.sessions.state == .signedOut)
  }

  @Test("offline while finishing: the same link can be tried again", arguments: Shape.allCases)
  func offlineRetry(shape: Shape) async throws {
    let h = harness([Self.sent, .failure(.offline), Self.session])
    _ = try await h.service.sendEmail(to: "person@example.com")
    await #expect(throws: AuthError.offline) { try await h.service.handle(shape.url()) }
    try await h.service.handle(shape.url())
    #expect(await h.sessions.state != .signedOut)
  }

  @Test(
    "guard: a sign-in link without via=app (asked for on the web) is refused with no request and no session",
    arguments: [
      "https://nettledger.com/auth/confirm?token_hash=h1&type=email",
      "https://nett-ledger.vercel.app/auth/confirm?token_hash=h1&type=email",
      "https://nettledger.com/auth/confirm?token_hash=h1&type=email&via=web",
    ])
  func webLinks(link: String) async throws {
    let h = harness([Self.sent, Self.session])
    _ = try await h.service.sendEmail(to: "person@example.com")
    let url = try #require(URL(string: link))
    #expect(h.service.isSignInLink(url), "said in words, not routed elsewhere")
    await #expect(throws: AuthError.linkForWeb) { try await h.service.handle(url) }
    #expect(h.transport.requests.count == 1)
    #expect(await h.sessions.state == .signedOut)
    _ = try await h.pending.current()
  }

  @Test(
    "guard: another email's link (recovery, invite, email change) is refused with no request and no session",
    arguments: ["recovery", "invite", "email_change", "magiclink", "signup"])
  func otherEmailLinks(type: String) async throws {
    let h = harness([Self.sent, Self.session])
    _ = try await h.service.sendEmail(to: "person@example.com")
    for link in [
      "https://nettledger.com/auth/confirm?token_hash=h1&type=\(type)&via=app",
      "https://nett-ledger.vercel.app/auth/confirm?token_hash=h1&type=\(type)",
    ] {
      let url = try #require(URL(string: link))
      #expect(h.service.isSignInLink(url), "said in words, not routed elsewhere")
      await #expect(throws: AuthError.linkNotForSignIn) { try await h.service.handle(url) }
    }
    #expect(h.transport.requests.count == 1)
    #expect(await h.sessions.state == .signedOut)
    _ = try await h.pending.current()
  }

  @Test("an error redirect is an error, other URLs are not ours")
  func otherURLs() async throws {
    let h = harness([])
    await #expect(throws: AuthError.linkExpired) {
      try await h.service.handle(URL(string: "nett://auth/callback#error=access_denied&error_code=otp_expired")!)
    }
    #expect(try await h.service.handle(URL(string: "nett://open/questions?q=1")!) == false)
    #expect(try await h.service.handle(URL(string: "https://nettledger.com/questions")!) == false)
    #expect(h.transport.requests.isEmpty)
  }

  @Test("either link after a sign-in by the other way cannot sign in again", arguments: Shape.allCases)
  func linkAfterCode(shape: Shape) async throws {
    let h = harness([Self.sent, Self.session])
    _ = try await h.service.sendEmail(to: "person@example.com")
    try await h.service.verifyCode("000000", email: "person@example.com")
    await #expect(throws: AuthError.alreadySignedIn) { try await h.service.handle(shape.url()) }
    #expect(h.transport.requests.count == 2)
  }

  // MARK: The code

  @Test("the typed code signs in: POST /verify { type: email, email, token }, then nothing is pending")
  func codeRoundTrip() async throws {
    let h = harness([Self.sent, Self.session])
    _ = try await h.service.sendEmail(to: "person@example.com")
    try await h.service.verifyCode("000 000", email: "person@example.com")
    let verify = try #require(h.transport.requests.last)
    #expect(verify.url?.absoluteString == "https://project.supabase.test/auth/v1/verify")
    #expect(KitJSON.object(verify.httpBody) == ["type": "email", "email": "person@example.com", "token": "000000"])
    #expect(await h.sessions.state == .signedIn(userId: GoTrueSamples.userId, email: "person@example.com"))
    await #expect(throws: AuthError.linkFromAnotherDevice) { try await h.pending.current() }
  }

  @Test("a code needs nothing pending: the person typed both the address and the code")
  func codeWithoutPending() async throws {
    let h = harness([Self.session])
    try await h.service.verifyCode("000000", email: "person@example.com")
    #expect(await h.sessions.state == .signedIn(userId: GoTrueSamples.userId, email: "person@example.com"))
  }

  @Test("a wrong code is refused; what is pending stays, and the right code or the link still works")
  func wrongCode() async throws {
    let h = harness([Self.sent, Self.codeRefused, Self.session])
    _ = try await h.service.sendEmail(to: "person@example.com")
    await #expect(throws: AuthError.codeRejected) { try await h.service.verifyCode("000001", email: "person@example.com") }
    _ = try await h.pending.current()
    try await h.service.handle(Shape.pkceCallback.url())
    #expect(await h.sessions.currentSession != nil)
  }

  @Test("an incomplete code or a bad address never leaves the phone")
  func codeRefusedLocally() async {
    let h = harness([])
    await #expect(throws: AuthError.incompleteCode) { try await h.service.verifyCode("12345", email: "person@example.com") }
    await #expect(throws: AuthError.invalidEmail) { try await h.service.verifyCode("000000", email: "person") }
    #expect(h.transport.requests.isEmpty)
  }

  @Test("signed in, a code never signs in again: no request, the session unchanged")
  func codeWhileSignedIn() async throws {
    let h = harness([Self.session])
    try await h.sessions.signIn(Self.mine(clock))
    await #expect(throws: AuthError.alreadySignedIn) { try await h.service.verifyCode("000000", email: "person@example.com") }
    #expect(h.transport.requests.isEmpty)
    #expect(await h.sessions.currentSession?.userId == "me")
  }

  @Test("a code that signs in another address: that session is signed out at once, never stored")
  func codeEmailMismatch() async throws {
    let other = RecordingTransport.Reply.json(200, GoTrueSamples.session(access: "other-access", email: "other@example.com"))
    let h = harness([other, .json(204)])
    await #expect(throws: AuthError.invalidResponse) { try await h.service.verifyCode("000000", email: "person@example.com") }
    #expect(await h.sessions.state == .signedOut)
    #expect(h.store.saves == 0)
    let logout = try #require(h.transport.requests.last)
    #expect(logout.url?.path().hasSuffix("/logout") == true)
    #expect(logout.value(forHTTPHeaderField: "Authorization") == "Bearer other-access")
  }

  @Test("too many code tries from here: the limiter's seconds come back")
  func codeTries() async {
    let h = harness([.json(429, #"{"code":"over_request_rate_limit"}"#, headers: ["Retry-After": "9"])])
    await #expect(throws: AuthError.tooManyRequests(retryAfter: 9)) {
      try await h.service.verifyCode("000000", email: "person@example.com")
    }
  }

  // MARK: Passkeys and storage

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

  @Test("a Keychain that refuses the session is a plain storage error, for either link or a code; each refused session is ended")
  func storageFailure() async throws {
    let loggedOut = RecordingTransport.Reply.empty(204)
    let h = harness([Self.sent, Self.session, loggedOut, Self.session, loggedOut, Self.session, loggedOut])
    _ = try await h.service.sendEmail(to: "person@example.com")
    h.store.failSaves(true)
    await #expect(throws: AuthError.storageFailed) { try await h.service.handle(Shape.pkceCallback.url()) }
    await #expect(throws: AuthError.storageFailed) { try await h.service.handle(Shape.universalLink.url()) }
    await #expect(throws: AuthError.storageFailed) { try await h.service.verifyCode("000000", email: "person@example.com") }
    #expect(h.transport.requests.filter { $0.url?.lastPathComponent == "logout" }.count == 3)
  }
}
