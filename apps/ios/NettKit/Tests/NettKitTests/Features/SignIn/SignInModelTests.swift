import Foundation
import Testing

@testable import NettKit

@Suite("Sign in: the screen's model (one screen, before and after the cutover)")
@MainActor
struct SignInModelTests {
  let clock = TestClock()

  /// `keychain`: pass the same one to two models for a send, then a relaunch.
  func model(
    _ replies: [RecordingTransport.Reply], keychain: InMemoryKeychain = InMemoryKeychain()
  ) -> (SignInModel, SessionManager, RecordingTransport) {
    let (client, sessions, transport, _) = Shell.auth(replies, signedIn: false, clock: clock)
    let pending = PendingPKCEStore(keychain: keychain, now: clock.now)
    let service = SignInService(client: client, sessions: sessions, pending: pending)
    return (SignInModel(service: service, now: clock.now), sessions, transport)
  }

  /// A model on "Check your email" for person@example.com, the email sent at `clock.date`.
  func sent(_ replies: [RecordingTransport.Reply]) async -> (SignInModel, SessionManager, RecordingTransport) {
    let (model, sessions, transport) = model([Self.sentReply] + replies)
    model.email = "person@example.com"
    await model.sendEmail()
    return (model, sessions, transport)
  }

  static let sentReply = RecordingTransport.Reply.json(200, "{}")
  static let session = RecordingTransport.Reply.json(200, GoTrueSamples.session())
  static let wrongCode = RecordingTransport.Reply.json(403, #"{"code":"otp_expired","message":"Token has expired or is invalid"}"#)
  static let resendLimit = RecordingTransport.Reply.json(
    429, #"{"code":"over_email_send_rate_limit","msg":"For security purposes, you can only request this after 42 seconds."}"#)
  static let hourlyLimit = RecordingTransport.Reply.json(
    429, #"{"code":"over_email_send_rate_limit","msg":"email rate limit exceeded"}"#)
  static let ipLimit = RecordingTransport.Reply.json(
    429, #"{"code":"over_request_rate_limit","msg":"Request rate limit reached"}"#, headers: ["Retry-After": "9"])

  // MARK: Words

  @Test("the words: the link leads, the code is the secondary path (proposed wording for the owner)")
  func copy() {
    let (model, _, _) = model([])
    #expect(SignInModel.title == "Sign in")
    #expect(SignInModel.purpose == "Your bank SMS and statements, reconciled to the cent.")
    #expect(model.sendLabel == "Email me a sign-in link")
    #expect(model.passkeyLabel == "Sign in with a passkey")
    #expect(SignInModel.passkeyHint == "Works once you have added a passkey after signing in.")
    #expect(SignInModel.sentTitle == "Check your email")
    #expect(SignInModel.sentTo("person@example.com") == "Link sent to person@example.com")
    #expect(
      SignInModel.sentBody
        == "Open the sign-in link from Nett on this iPhone within 15 minutes; it works once. If Safari opens first, tap Open when it asks to open Nett.")
    #expect(SignInModel.openMailLabel == "Open Mail")
    #expect(SignInModel.codeHint == "Or type the 6-digit code if your email shows one")
    #expect(SignInModel.codeFieldLabel == "Code")
    #expect(SignInModel.codePlaceholder == "6-digit code")
    #expect(SignInModel.differentEmailLabel == "Use a different email")
    #expect(model.verifyLabel == "Sign in")
  }

  // MARK: The email

  @Test("sending moves to Check your email with the address, a 60 s resend countdown, an empty code")
  func send() async throws {
    let (model, _, transport) = model([Self.sentReply, Self.sentReply])
    model.email = "  person@example.com "
    await model.sendEmail()
    #expect(model.stage == .sent(email: "person@example.com"))
    #expect(model.message == nil)
    #expect(model.code.isEmpty)
    #expect(!model.showsVerifyButton)
    #expect(model.emailsSent == 1, "the success haptic's trigger")
    #expect(model.secondsUntilResend(at: clock.date) == 60)
    #expect(model.resendLabel(at: clock.date) == "Send again in 60 s")
    let request = try #require(transport.requests.first)
    #expect(request.url?.query() == "redirect_to=nett%3A%2F%2Fauth%2Fcallback")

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

  @Test("GoTrue's per-address wait counts down live in D-046 words, then says you can ask again")
  func resendWait() async {
    let (model, _, _) = model([Self.resendLimit])
    model.email = "person@example.com"
    await model.sendEmail()
    #expect(model.stage == .enterEmail)
    #expect(
      model.limitNotice(at: clock.date)
        == "A sign-in link was sent to this address a moment ago. Use it, or ask for another in 42 seconds.")
    clock.advance(by: 41)
    #expect(model.limitNotice(at: clock.date)?.contains("in 1 second.") == true)
    clock.advance(by: 1)
    #expect(model.limitNotice(at: clock.date) == "You can ask for a new link now.")
  }

  @Test("the hourly limit (2 sign-in emails an hour in production) and the per-IP limit have their own words")
  func otherLimits() async {
    let (hourly, _, _) = model([Self.hourlyLimit])
    hourly.email = "person@example.com"
    await hourly.sendEmail()
    #expect(
      hourly.limitNotice(at: clock.date)
        == "Nett can only send a few sign-in emails an hour right now. Try again within the hour, or use a passkey.")

    let (ip, _, _) = model([Self.ipLimit])
    ip.email = "person@example.com"
    await ip.sendEmail()
    #expect(ip.limitNotice(at: clock.date) == "Too many tries from here just now. Try again in 9 seconds.")
    #expect(ip.secondsUntilResend(at: clock.date) == 9)
  }

  @Test("a resend refused on Check your email keeps the step and the code field, and says why")
  func resendRefused() async {
    let (model, _, _) = await sent([Self.hourlyLimit, .failure(.offline)])
    model.code = "12"
    clock.advance(by: 60)
    await model.resend()
    #expect(model.stage == .sent(email: "person@example.com"))
    #expect(model.limitNotice(at: clock.date) == AuthError.hourlyEmailLimit.message)
    #expect(model.code == "12", "a refused resend sends no new code, so the typed digits stay")
    await model.resend()
    #expect(model.message == "No connection. Check you're online and try again.")
  }

  @Test("a resend that goes out clears the code typed so far (the new email's code replaces it)")
  func resendClearsCode() async {
    let (model, _, _) = await sent([Self.wrongCode, Self.sentReply])
    model.code = "000001"
    await model.verifyCode()
    #expect(model.codeMessage != nil)
    clock.advance(by: 60)
    await model.resend()
    #expect(model.code.isEmpty)
    #expect(model.codeMessage == nil)
  }

  @Test("Use a different email goes back, keeps the address typed, and forgets the code")
  func differentEmail() async {
    let (model, _, _) = await sent([Self.wrongCode])
    model.code = "000001"
    await model.verifyCode()
    model.useDifferentEmail()
    #expect(model.stage == .enterEmail)
    #expect(model.email == "person@example.com")
    #expect(model.message == nil)
    #expect(model.code.isEmpty)
    #expect(model.codeMessage == nil)
  }

  // MARK: After a relaunch

  @Test("relaunched within 15 minutes of a send: Check your email comes back for that address; nothing is sent")
  func resumeAfterRelaunch() async throws {
    let keychain = InMemoryKeychain()
    let (before, _, _) = model([Self.sentReply], keychain: keychain)
    before.email = "person@example.com"
    await before.sendEmail()
    clock.advance(by: 20)

    let (after, sessions, transport) = model([Self.session], keychain: keychain)
    await after.resumeSentEmail()
    #expect(after.stage == .sent(email: "person@example.com"))
    #expect(after.email == "person@example.com", "Use a different email keeps it")
    #expect(transport.requests.isEmpty)
    #expect(after.secondsUntilResend(at: clock.date) == 40, "the countdown goes on from the send")
    #expect(after.emailsSent == 0, "no success haptic for a step that came back")
    after.code = "000000"
    await after.verifyCode()
    #expect(await sessions.state == .signedIn(userId: GoTrueSamples.userId, email: "person@example.com"))
  }

  @Test("after a relaunch a refused code is still worded from when the email went out")
  func resumedCodeWording() async {
    let keychain = InMemoryKeychain()
    let (before, _, _) = model([Self.sentReply], keychain: keychain)
    before.email = "person@example.com"
    await before.sendEmail()
    clock.advance(by: 14 * 60)
    let (after, _, _) = model([Self.wrongCode], keychain: keychain)
    await after.resumeSentEmail()
    clock.advance(by: 2 * 60)
    after.code = "000000"
    await after.verifyCode()
    #expect(after.codeMessage == "That code has expired. Send the link again for a new code.")
  }

  @Test("nothing comes back without an email sent here in the last 15 minutes")
  func noResume() async {
    let keychain = InMemoryKeychain()
    let (before, _, _) = model([Self.sentReply], keychain: keychain)
    before.email = "person@example.com"
    await before.sendEmail()
    clock.advance(by: 15 * 60 + 1)
    let (late, _, lateTransport) = model([], keychain: keychain)
    await late.resumeSentEmail()
    #expect(late.stage == .enterEmail)
    #expect(late.email.isEmpty)
    #expect(lateTransport.requests.isEmpty)

    let (fresh, _, _) = model([])
    await fresh.resumeSentEmail()
    #expect(fresh.stage == .enterEmail)
  }

  @Test("once per launch, and never over an address being typed")
  func resumeOnce() async {
    let keychain = InMemoryKeychain()
    let (before, _, _) = model([Self.sentReply], keychain: keychain)
    before.email = "person@example.com"
    await before.sendEmail()

    let (after, _, _) = model([], keychain: keychain)
    await after.resumeSentEmail()
    #expect(after.stage == .sent(email: "person@example.com"))
    after.useDifferentEmail()
    await after.resumeSentEmail()
    #expect(after.stage == .enterEmail, "Use a different email is not undone")

    let (typing, _, _) = model([], keychain: keychain)
    typing.email = "other@"
    await typing.resumeSentEmail()
    #expect(typing.stage == .enterEmail)
    #expect(typing.email == "other@")
  }

  // MARK: The code (secondary)

  @Test("the field keeps six digits from anything pasted, and checks a complete code by itself, once")
  func autoSubmit() async throws {
    let (model, sessions, transport) = await sent([Self.wrongCode, Self.session])
    model.code = "Your code: 000 001 (expires in 15 minutes)"
    #expect(model.code == "000001")
    #expect(model.showsVerifyButton)
    await model.submitIfComplete()
    #expect(transport.requests.count == 2)
    #expect(KitJSON.object(transport.requests[1].httpBody) == ["type": "email", "email": "person@example.com", "token": "000001"])
    #expect(model.codeMessage == "That code is not right. Check the latest email from Nett and try again.")

    await model.submitIfComplete()
    #expect(transport.requests.count == 2, "the same code is not sent again by itself")

    model.code = "00000"
    #expect(!model.showsVerifyButton)
    await model.submitIfComplete()
    #expect(transport.requests.count == 2, "five digits wait for the sixth")
    model.code = "000000"
    await model.submitIfComplete()
    #expect(transport.requests.count == 3, "an edited code checks again")
    #expect(await sessions.state == .signedIn(userId: GoTrueSamples.userId, email: "person@example.com"))
    #expect(model.stage == .enterEmail)
    #expect(model.code.isEmpty)
    #expect(model.emailSignIns == 1)
  }

  @Test("Sign in checks the same code again when tapped (after an offline try)")
  func retryByTap() async {
    let (model, sessions, transport) = await sent([.failure(.offline), Self.session])
    model.code = "000000"
    await model.submitIfComplete()
    #expect(model.codeMessage == "No connection. Check you're online and try again.")
    await model.verifyCode()
    #expect(transport.requests.count == 3)
    #expect(await sessions.state != .signedOut)
  }

  @Test("Sign in with fewer than six digits says what is missing, before any request")
  func incomplete() async {
    let (model, _, transport) = await sent([])
    model.code = "123"
    #expect(!model.canVerify(at: clock.date))
    await model.verifyCode()
    #expect(model.codeMessage == "Enter the 6-digit code from the email.")
    #expect(transport.requests.count == 1)
  }

  @Test("no code is checked from the email step: the field lives on Check your email")
  func noCodeBeforeSend() async {
    let (model, _, transport) = model([])
    model.email = "person@example.com"
    model.code = "000000"
    #expect(!model.canVerify(at: clock.date))
    await model.verifyCode()
    await model.submitIfComplete()
    #expect(transport.requests.isEmpty)
  }

  @Test("a refused code says expired once 15 minutes have passed since this iPhone sent the email")
  func expiredCode() async {
    let (model, _, _) = await sent([Self.wrongCode])
    clock.advance(by: 15 * 60 + 1)
    model.code = "000000"
    await model.verifyCode()
    #expect(model.codeMessage == "That code has expired. Send the link again for a new code.")
  }

  @Test("too many tries counts down, holds Sign in until it is over, then says you can try again")
  func tooManyTries() async {
    let limited = RecordingTransport.Reply.json(429, #"{"code":"over_request_rate_limit"}"#, headers: ["Retry-After": "9"])
    let (model, _, transport) = await sent([limited, Self.session])
    model.code = "000000"
    await model.verifyCode()
    #expect(model.verifyLimitNotice(at: clock.date) == "Too many tries. Try again in 9 seconds.")
    #expect(model.codeMessage == nil)
    #expect(!model.canVerify(at: clock.date))
    await model.verifyCode()
    #expect(transport.requests.count == 2, "held while the limit lasts")
    clock.advance(by: 9)
    #expect(model.verifyLimitNotice(at: clock.date) == "You can try the code again now.")
    #expect(model.canVerify(at: clock.date))
    await model.verifyCode()
    #expect(transport.requests.count == 3)
  }

  @Test("the hook hears a code sign-in once (the gate offers a passkey from it)")
  func hook() async {
    let (model, _, _) = await sent([Self.session])
    final class Heard { var count = 0 }
    let heard = Heard()
    model.onEmailSignIn = { heard.count += 1 }
    model.code = "000000"
    await model.verifyCode()
    #expect(heard.count == 1)
  }

  // MARK: Links

  @Test(
    "either link coming back on Check your email signs in, leaves the step, and counts an email sign-in",
    arguments: [
      "nett://auth/callback?code=abc-123",
      "https://nettledger.com/auth/confirm?token_hash=h1&type=email&via=app",
      "https://nett-ledger.vercel.app/auth/confirm?token_hash=h1&type=email&via=app",
    ])
  func linkBack(link: String) async throws {
    let (model, sessions, _) = await sent([Self.session])
    model.code = "12"
    #expect(await model.handle(url: try #require(URL(string: link))))
    #expect(model.emailSignIns == 1)
    #expect(model.linkError == nil)
    #expect(model.stage == .enterEmail)
    #expect(model.code.isEmpty)
    #expect(await sessions.state == .signedIn(userId: GoTrueSamples.userId, email: "person@example.com"))
  }

  @Test("a link that fails is said at the top; Check your email and its code field stay")
  func linkFails() async {
    let (model, _, _) = await sent([.json(403, #"{"code":"otp_expired","message":"Email link is invalid or has expired"}"#)])
    model.code = "12"
    _ = await model.handle(url: URL(string: "https://nett-ledger.vercel.app/auth/confirm?token_hash=h1&type=email&via=app")!)
    #expect(model.linkError == "That sign-in link has expired or was already used. Ask for a new link.")
    #expect(model.stage == .sent(email: "person@example.com"))
    #expect(model.code == "12")
  }

  @Test(
    "links refused in words, with no request: another iPhone's, another email's, one asked for on the web",
    arguments: [
      ("nett://auth/callback?code=abc-123", "Open the link on the iPhone that asked for it."),
      (
        "https://nettledger.com/auth/confirm?token_hash=h1&type=recovery&via=app",
        "That link isn't for signing in, so Nett can't use it here. To sign in, ask for a new link."
      ),
      (
        "https://nettledger.com/auth/confirm?token_hash=h1&type=email",
        "That sign-in link is for the web, so Nett can't use it here. To sign in here, ask for a new link."
      ),
    ])
  func refusedLinks(link: String, words: String) async throws {
    let (model, _, transport) = model([])
    #expect(await model.handle(url: try #require(URL(string: link))))
    #expect(model.linkError == words)
    #expect(model.emailSignIns == 0)
    #expect(transport.requests.isEmpty)
  }

  @Test("other URLs are not sign-in links")
  func notSignInLinks() async {
    let (model, _, transport) = model([])
    #expect(!(await model.handle(url: URL(string: "nett://open/questions")!)))
    #expect(!(await model.handle(url: URL(string: "https://nettledger.com/timeline")!)))
    #expect(model.linkError == nil)
    #expect(transport.requests.isEmpty)
  }

  // MARK: Passkey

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

  @Test("a refused passkey is said under the button, pointing to the email link")
  func passkeyRefused() async {
    let options = Shell.fixture("passkey-authentication-options")
    let (model, _, _) = model([.json(200, options), .json(400, #"{"code":"webauthn_verification_failed"}"#)])
    await model.signInWithPasskey(present: Shell.Sheet().assert)
    #expect(model.passkeyError == "No passkey worked for Nett. Sign in with an email link, then add a passkey.")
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
    let (model, _, _) = await sent([])
    model.code = "123456"
    model.reset()
    #expect(model.email.isEmpty)
    #expect(model.stage == .enterEmail)
    #expect(model.code.isEmpty)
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
      [.json(401, #"{"code":"bad_jwt"}"#), .json(200, GoTrueSamples.session(access: "access-2", refresh: "refresh-2", user: Shell.userId)),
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
