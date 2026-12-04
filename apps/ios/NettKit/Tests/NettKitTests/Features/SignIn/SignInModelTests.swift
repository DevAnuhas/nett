import Foundation
import Testing

@testable import NettKit

@Suite("Sign in: the screen's model, pkce mode (today's server)")
@MainActor
struct SignInModelTests {
  let clock = TestClock()

  func model(_ replies: [RecordingTransport.Reply], mode: EmailSignInMode = .pkce) -> (
    SignInModel, SessionManager, RecordingTransport
  ) {
    let (client, sessions, transport, _) = Shell.auth(replies, signedIn: false, clock: clock)
    let pending = PendingPKCEStore(keychain: InMemoryKeychain(), now: clock.now)
    let service = SignInService(client: client, sessions: sessions, pending: pending, mode: mode)
    return (SignInModel(service: service, mode: mode, now: clock.now), sessions, transport)
  }

  static let resendLimit = RecordingTransport.Reply.json(
    429, #"{"code":"over_email_send_rate_limit","msg":"For security purposes, you can only request this after 42 seconds."}"#)
  static let hourlyLimit = RecordingTransport.Reply.json(
    429, #"{"code":"over_email_send_rate_limit","msg":"email rate limit exceeded"}"#)
  static let ipLimit = RecordingTransport.Reply.json(
    429, #"{"code":"over_request_rate_limit","msg":"Request rate limit reached"}"#, headers: ["Retry-After": "9"])

  @Test("the web's words")
  func copy() {
    let (model, _, _) = model([])
    #expect(SignInModel.title == "Sign in")
    #expect(SignInModel.purpose == "Your bank SMS and statements, reconciled to the cent.")
    #expect(model.sendLabel == "Email me a sign-in link")
    #expect(model.passkeyLabel == "Sign in with a passkey")
    #expect(SignInModel.sentTitle == "Check your email")
    #expect(model.sentBody.contains("within 15 minutes"))
    #expect(model.sentBody.contains("Safari"))
    #expect(model.passkeyHint == "Works once you have added a passkey after signing in.")
    #expect(!model.emailIsPrimary, "the passkey leads while the link needs Safari")
    #expect(!model.offersHaveCode, "today's email carries no code")
  }

  @Test("sending moves to the sent step with the address and a 60 s resend countdown")
  func send() async {
    let (model, _, transport) = model([.json(200), .json(200)])
    model.email = "  person@example.com "
    await model.sendEmail()
    #expect(model.stage == .sent(email: "person@example.com"))
    #expect(model.message == nil)
    #expect(model.secondsUntilResend(at: clock.date) == 60)
    #expect(model.resendLabel(at: clock.date) == "Send again in 60 s")
    #expect(transport.requests.count == 1)

    await model.resend()
    #expect(transport.requests.count == 1, "resend is refused before the wait is over")

    clock.advance(by: 60)
    #expect(model.resendLabel(at: clock.date) == "Send the link again")
    await model.resend()
    #expect(transport.requests.count == 2)
    #expect(model.secondsUntilResend(at: clock.date) == 60)
  }

  @Test("an invalid address is said at the field, before any request")
  func invalidEmail() async {
    let (model, _, transport) = model([])
    model.email = "not an email"
    await model.sendEmail()
    #expect(model.stage == .enterEmail)
    #expect(model.message == "Enter an email address, like you@example.com.")
    #expect(transport.requests.isEmpty)
  }

  @Test("GoTrue's per-address wait counts down live, then says you can ask again")
  func resendWait() async {
    let (model, _, _) = model([Self.resendLimit])
    model.email = "person@example.com"
    await model.sendEmail()
    #expect(model.stage == .enterEmail)
    #expect(model.limitNotice(at: clock.date)?.contains("ask for another in 42 seconds") == true)
    clock.advance(by: 41)
    #expect(model.limitNotice(at: clock.date)?.contains("in 1 second.") == true)
    clock.advance(by: 1)
    #expect(model.limitNotice(at: clock.date) == "You can ask for a new link now.")
  }

  @Test("the hourly limit and the per-IP limit have their own words")
  func otherLimits() async {
    let (hourly, _, _) = model([Self.hourlyLimit])
    hourly.email = "person@example.com"
    await hourly.sendEmail()
    #expect(hourly.limitNotice(at: clock.date) == AuthError.hourlyEmailLimit.message)

    let (ip, _, _) = model([Self.ipLimit])
    ip.email = "person@example.com"
    await ip.sendEmail()
    #expect(ip.limitNotice(at: clock.date) == "Too many tries from here just now. Try again in 9 seconds.")
    #expect(ip.secondsUntilResend(at: clock.date) == 9)
  }

  @Test("offline is said plainly; using a different email goes back")
  func offlineAndBack() async {
    let (model, _, _) = model([.json(200), .failure(.offline)])
    model.email = "person@example.com"
    await model.sendEmail()
    clock.advance(by: 61)
    await model.resend()
    #expect(model.stage == .sent(email: "person@example.com"))
    #expect(model.message == "No connection. Check you're online and try again.")
    model.useDifferentEmail()
    #expect(model.stage == .enterEmail)
    #expect(model.message == nil)
    #expect(model.email == "person@example.com")
  }

  @Test("the link coming back signs in and counts an email sign-in")
  func linkBack() async throws {
    let (model, sessions, _) = model([.json(200), .json(200, GoTrueSamples.session())])
    model.email = "person@example.com"
    await model.sendEmail()
    let handled = await model.handle(url: URL(string: "nett://auth/callback?code=abc-123")!)
    #expect(handled)
    #expect(model.emailSignIns == 1)
    #expect(model.linkError == nil)
    #expect(await sessions.state == .signedIn(userId: GoTrueSamples.userId, email: "person@example.com"))
  }

  @Test("I have a code is not offered in pkce mode")
  func noHaveCode() {
    let (model, _, _) = model([])
    model.email = "person@example.com"
    model.haveCode()
    #expect(model.stage == .enterEmail)
  }

  @Test("a link from another iPhone is refused in words; other URLs are not sign-in links")
  func otherLinks() async {
    let (model, _, transport) = model([])
    #expect(await model.handle(url: URL(string: "nett://auth/callback?code=abc-123")!))
    #expect(model.linkError == "Open the link on the iPhone that asked for it.")
    #expect(model.emailSignIns == 0)
    #expect(!(await model.handle(url: URL(string: "nett://open/questions")!)))
    #expect(transport.requests.isEmpty)
  }

  @Test("a passkey signs in; cancelling the sheet says nothing")
  func passkey() async throws {
    let options = Shell.fixture("passkey-authentication-options")
    let (model, sessions, _) = model([.json(200, options), .json(200, GoTrueSamples.session()), .json(200, options)])
    let sheet = Shell.Sheet()
    await model.signInWithPasskey(present: sheet.assert)
    #expect(model.passkeyError == nil)
    #expect(!model.isPasskeyPending)
    #expect(await sessions.state != .signedOut)

    let cancelled = Shell.Sheet(error: .passkeyCancelled)
    await model.signInWithPasskey(present: cancelled.assert)
    #expect(model.passkeyError == nil)
  }

  @Test("a refused passkey is said under the button")
  func passkeyRefused() async {
    let options = Shell.fixture("passkey-authentication-options")
    let (model, _, _) = model([.json(200, options), .json(400, #"{"code":"webauthn_verification_failed"}"#)])
    await model.signInWithPasskey(present: Shell.Sheet().assert)
    #expect(model.passkeyError == AuthError.noPasskey.message)
  }

  @Test("AutoFill stays quiet until a passkey is chosen, then speaks like the button")
  func autoFill() async {
    let options = Shell.fixture("passkey-authentication-options")
    let (quiet, _, _) = model([.failure(.offline)])
    await quiet.autoFillPasskey(present: Shell.Sheet().assert)
    #expect(quiet.passkeyError == nil)

    let (dismissed, _, _) = model([.json(200, options)])
    await dismissed.autoFillPasskey(present: Shell.Sheet(error: .noPasskey).assert)
    #expect(dismissed.passkeyError == nil)

    let (chosen, _, _) = model([.json(200, options), .json(400, "{}")])
    await chosen.autoFillPasskey(present: Shell.Sheet().assert)
    #expect(chosen.passkeyError == AuthError.noPasskey.message)
  }

  @Test("reset clears everything for the next person")
  func reset() async {
    let (model, _, _) = model([.json(200)])
    model.email = "person@example.com"
    await model.sendEmail()
    model.reset()
    #expect(model.email.isEmpty)
    #expect(model.stage == .enterEmail)
    #expect(model.secondsUntilResend(at: clock.date) == 0)
  }
}

@Suite("Sign in: the passkey offer")
@MainActor
struct PasskeyOfferTests {
  let clock = TestClock()

  @Test("offered only after an email sign-in, not in the demo, on a phone that can, outside Not now")
  func policy() {
    let now = clock.date
    #expect(PasskeyOfferPolicy.shouldOffer(afterEmailSignIn: true, isDemo: false, canMakePasskeys: true, notNowUntil: nil, now: now))
    #expect(!PasskeyOfferPolicy.shouldOffer(afterEmailSignIn: false, isDemo: false, canMakePasskeys: true, notNowUntil: nil, now: now))
    #expect(!PasskeyOfferPolicy.shouldOffer(afterEmailSignIn: true, isDemo: true, canMakePasskeys: true, notNowUntil: nil, now: now))
    #expect(!PasskeyOfferPolicy.shouldOffer(afterEmailSignIn: true, isDemo: false, canMakePasskeys: false, notNowUntil: nil, now: now))
    #expect(!PasskeyOfferPolicy.shouldOffer(afterEmailSignIn: true, isDemo: false, canMakePasskeys: true, notNowUntil: now + 1, now: now))
    #expect(PasskeyOfferPolicy.shouldOffer(afterEmailSignIn: true, isDemo: false, canMakePasskeys: true, notNowUntil: now, now: now))
    #expect(PasskeyOfferPolicy.notNowUntil(now) == now + 30 * 86_400)
  }

  func offer(_ replies: [RecordingTransport.Reply]) -> (PasskeyOfferModel, RecordingTransport, Preferences) {
    let (client, sessions, transport, _) = Shell.auth(replies, clock: clock)
    let preferences = Preferences.inMemory()
    let model = PasskeyOfferModel(
      account: PasskeyAccount(client: client, sessions: sessions), preferences: preferences, now: clock.now)
    model.evaluate(afterEmailSignIn: true, isDemo: false, canMakePasskeys: true)
    return (model, transport, preferences)
  }

  @Test("Add a passkey: options with the bearer, the sheet, verify; then added")
  func add() async throws {
    let (model, transport, _) = offer([.json(200, Shell.fixture("passkey-registration-options")), .json(200, Shell.addedPasskeyJSON)])
    #expect(model.phase == .offer)
    let sheet = Shell.Sheet()
    await model.add(present: sheet.register)
    #expect(model.phase == .added)
    #expect(sheet.count == 1)
    #expect(transport.requests.map { $0.url?.path() } == [
      "/auth/v1/passkeys/registration/options", "/auth/v1/passkeys/registration/verify",
    ])
    #expect(transport.requests.allSatisfy { $0.header("Authorization") == "Bearer access-1" })
  }

  @Test("cancelling the sheet goes back to the offer; a failure says the web's words")
  func cancelAndFail() async {
    let options = Shell.fixture("passkey-registration-options")
    let (model, _, _) = offer([.json(200, options), .json(200, options), .json(400, "{}")])
    await model.add(present: Shell.Sheet(error: .passkeyCancelled).register)
    #expect(model.phase == .offer)
    await model.add(present: Shell.Sheet().register)
    #expect(model.phase == .failed("That passkey was not added. Try again, or add one later in Settings."))
  }

  @Test("Not now is remembered for 30 days, and the offer stays away meanwhile")
  func notNow() {
    let (model, _, preferences) = offer([])
    model.notNow()
    #expect(model.phase == .hidden)
    #expect(preferences.value(PreferenceKeys.passkeyOfferNotNowUntil) == clock.date + 30 * 86_400)
    model.evaluate(afterEmailSignIn: true, isDemo: false, canMakePasskeys: true)
    #expect(model.phase == .hidden)
  }

  @Test("swiping the offer away counts as Not now; hiding at sign-out remembers nothing")
  func closeAndHide() {
    let (swiped, _, preferences) = offer([])
    swiped.close()
    #expect(preferences.value(PreferenceKeys.passkeyOfferNotNowUntil) != nil)

    let (hidden, _, other) = offer([])
    hidden.hide()
    #expect(hidden.phase == .hidden)
    #expect(other.value(PreferenceKeys.passkeyOfferNotNowUntil) == nil)
  }

  @Test("a 401 refreshes the session once and retries")
  func refreshOnce() async throws {
    let (client, sessions, transport, _) = Shell.auth(
      [.json(401, #"{"code":"bad_jwt"}"#), .json(200, GoTrueSamples.session(access: "access-2", refresh: "refresh-2")),
       .json(200, Shell.passkeyListJSON)],
      clock: clock)
    let items = try await PasskeyAccount(client: client, sessions: sessions).list()
    #expect(items.count == 2)
    #expect(transport.requests.last?.header("Authorization") == "Bearer access-2")
  }

  @Test("signed out: no request at all")
  func signedOut() async {
    let (client, sessions, transport, _) = Shell.auth([], signedIn: false, clock: clock)
    await #expect(throws: AuthError.signedOut) { try await PasskeyAccount(client: client, sessions: sessions).list() }
    #expect(transport.requests.isEmpty)
  }
}
