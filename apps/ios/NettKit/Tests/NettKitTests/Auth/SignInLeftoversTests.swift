import Foundation
import Testing

@testable import NettKit

/// What a finished sign-in must not leave behind (security review, 4 Dec 2026): a link that
/// already signed someone in must not count as a sign-in again once nobody is, and a sign-in by
/// another route must end the email sign-in still pending. Both outlived the session they belonged
/// to. Synthetic addresses and tokens only.
@Suite("Auth: what a sign-in leaves behind")
struct SignInLeftoversTests {
  let clock = TestClock()

  static let sent = RecordingTransport.Reply.json(200, "{}")
  static let session = RecordingTransport.Reply.json(200, GoTrueSamples.session())
  static let loggedOut = RecordingTransport.Reply.empty(204)

  /// GoTrue's answer to a link it already used, as each shape meets it.
  static func used(_ link: String) -> RecordingTransport.Reply {
    link.hasPrefix("nett:")
      ? .json(404, #"{"code":"flow_state_not_found","message":"invalid flow state"}"#)
      : .json(403, #"{"code":"otp_expired","message":"Email link is invalid or has expired"}"#)
  }

  /// Both shapes a sign-in link comes back in.
  static let links = [
    "nett://auth/callback?code=used-1",
    "https://nettledger.com/auth/confirm?token_hash=used-1&type=email&via=app",
  ]

  struct Harness {
    let service: SignInService
    let sessions: SessionManager
    let pending: PendingPKCEStore
    let transport: RecordingTransport
  }

  func harness(_ replies: [RecordingTransport.Reply]) -> Harness {
    let transport = RecordingTransport(replies)
    let client = GoTrueClient(config: testConfig, transport: transport, now: clock.now)
    let sessions = SessionManager(refresher: client, store: MemorySessionStore(), now: clock.now)
    let pending = PendingPKCEStore(keychain: InMemoryKeychain(), now: clock.now)
    let service = SignInService(client: client, sessions: sessions, pending: pending)
    return Harness(service: service, sessions: sessions, pending: pending, transport: transport)
  }

  /// Sign-out as `SignOutSequence` does it for these steps: the session, then what is pending.
  func signOut(_ h: Harness) async {
    await h.sessions.signOut()
    await h.pending.clear()
  }

  // MARK: A used link after sign-out

  @Test(
    "a link that signed in, opened again after sign-out, is refused: never a quiet success with nobody signed in",
    arguments: links)
  func usedLinkAfterSignOut(link: String) async throws {
    let url = try #require(URL(string: link))
    let h = harness([Self.sent, Self.session, Self.loggedOut, Self.used(link)])
    _ = try await h.service.sendEmail(to: "person@example.com")
    try await h.service.handle(url)
    #expect(await h.sessions.state != .signedOut)
    await signOut(h)
    await #expect(throws: AuthError.self, "nobody is signed in, so the used link must say it did not work") {
      try await h.service.handle(url)
    }
    #expect(await h.sessions.state == .signedOut)
  }

  @Test(
    "the screen never counts a used link as an email sign-in after sign-out: no hook, a refusal in words",
    arguments: links)
  @MainActor
  func usedLinkIsNoEmailSignIn(link: String) async throws {
    let url = try #require(URL(string: link))
    let h = harness([Self.sent, Self.session, Self.loggedOut, Self.used(link)])
    let model = SignInModel(service: h.service, now: clock.now)
    model.email = "person@example.com"
    await model.sendEmail()
    #expect(await model.handle(url: url))
    #expect(model.emailSignIns == 1)
    await signOut(h)
    model.reset()
    final class Heard { var count = 0 }
    let heard = Heard()
    // The gate offers a passkey from this hook: heard with nobody signed in, the offer waits for
    // the next sign-in, a passkey one included.
    model.onEmailSignIn = { heard.count += 1 }
    #expect(await model.handle(url: url))
    #expect(heard.count == 0, "nobody signed in")
    #expect(model.emailSignIns == 1)
    #expect(model.linkError != nil, "the person is told the link did not work")
    #expect(await h.sessions.state == .signedOut)
  }

  // MARK: A passkey sign-in and the pending email

  @Test("a passkey sign-in ends the email sign-in still pending: Check your email and its link go with it")
  func passkeyEndsPending() async throws {
    let options = String(decoding: try KitRepo.fixture("auth/passkey-authentication-options.json"), as: UTF8.self)
    let h = harness([Self.sent, .json(200, options), Self.session])
    _ = try await h.service.sendEmail(to: "person@example.com")
    let challenge = try await h.service.passkeyOptions()
    try await h.service.completePasskey(
      challengeId: challenge.challengeId,
      assertion: PasskeyAssertion(
        credentialId: Data([1]), clientDataJSON: Data([2]), authenticatorData: Data([3]), signature: Data([4]),
        userHandle: nil))
    #expect(await h.sessions.state != .signedOut)
    // A session that then ends without Sign out (a refused refresh, a 401 through the session
    // guard) clears only the session: what is pending must already be gone.
    #expect(await h.service.sentEmail() == nil, "Check your email must not come back after a relaunch")
    await #expect(throws: AuthError.linkFromAnotherDevice) { try await h.pending.current() }
  }
}
