import Foundation
import Testing

@testable import NettKit

@Suite("Sign in: the code step (code mode, the default)")
@MainActor
struct SignInCodeModelTests {
  let clock = TestClock()

  func model(_ replies: [RecordingTransport.Reply]) -> (SignInModel, SessionManager, RecordingTransport) {
    let (client, sessions, transport, _) = Shell.auth(replies, signedIn: false, clock: clock)
    let pending = PendingPKCEStore(keychain: InMemoryKeychain(), now: clock.now)
    let service = SignInService(client: client, sessions: sessions, pending: pending, mode: .code)
    return (SignInModel(service: service, mode: .code, now: clock.now), sessions, transport)
  }

  /// A model already on the code step for person@example.com, the code sent at `clock.date`.
  func sent(_ replies: [RecordingTransport.Reply]) async -> (SignInModel, SessionManager, RecordingTransport) {
    let (model, sessions, transport) = model([.json(200, "{}")] + replies)
    model.email = "person@example.com"
    await model.sendEmail()
    return (model, sessions, transport)
  }

  static let wrongCode = RecordingTransport.Reply.json(403, #"{"code":"otp_expired","message":"Token has expired or is invalid"}"#)
  static let session = RecordingTransport.Reply.json(200, GoTrueSamples.session())

  @Test("the web's codes-on words")
  func copy() async {
    let (model, _, _) = model([.json(200, "{}")])
    #expect(model.emailIsPrimary, "Email me a code is the one prominent button")
    #expect(model.offersHaveCode)
    #expect(model.sendLabel == "Email me a code")
    #expect(model.passkeyHint == "Works once you have added a passkey after signing in with a code.")
    #expect(SignInModel.haveCodeLabel == "I have a code")
    #expect(SignInModel.codeTitle == "Enter your code")
    #expect(SignInModel.newCodeLabel == "Send a new code")
    #expect(SignInModel.differentEmailLabel == "Use a different email")
    #expect(model.verifyLabel == "Sign in")
    #expect(model.codeBody == nil, "no code step yet")
    model.email = "person@example.com"
    await model.sendEmail()
    #expect(model.codeBody == "We sent a 6-digit code to person@example.com. It expires in 15 minutes.")
  }

  @Test("Email me a code: POST /otp, then the code step for the address with a 60 s countdown")
  func send() async throws {
    let (model, _, transport) = await sent([])
    #expect(model.stage == .enterCode(email: "person@example.com"))
    #expect(model.message == nil)
    let request = try #require(transport.requests.first)
    #expect(KitJSON.object(request.httpBody) == ["email": "person@example.com", "create_user": true])
    #expect(model.newCodeWait(at: clock.date) == "You can ask for a new code in 60 seconds.")
    clock.advance(by: 59)
    #expect(model.newCodeWait(at: clock.date) == "You can ask for a new code in 1 second.")
    clock.advance(by: 1)
    #expect(model.newCodeWait(at: clock.date) == nil)
  }

  @Test("the field keeps six digits from anything pasted, and checks a complete code by itself, once")
  func autoSubmit() async throws {
    let (model, sessions, transport) = await sent([Self.wrongCode, Self.session])
    model.code = "Your code: 000 001 (expires in 15 minutes)"
    #expect(model.code == "000001")
    await model.submitIfComplete()
    #expect(transport.requests.count == 2)
    #expect(KitJSON.object(transport.requests[1].httpBody) == ["type": "email", "email": "person@example.com", "token": "000001"])
    #expect(model.codeMessage == "That code is not right. Check the latest email from Nett and try again.")

    await model.submitIfComplete()
    #expect(transport.requests.count == 2, "the same code is not sent again by itself")

    model.code = "00000"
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

  @Test("a refused code says expired once 15 minutes have passed since this iPhone sent it")
  func expiredCode() async {
    let (model, _, _) = await sent([Self.wrongCode])
    clock.advance(by: 15 * 60 + 1)
    model.code = "000000"
    await model.verifyCode()
    #expect(model.codeMessage == "That code has expired. Send a new code.")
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

  @Test("Send a new code: refused before the wait is over, then a fresh code with its own countdown")
  func newCode() async {
    let (model, _, transport) = await sent([.json(200, "{}")])
    model.code = "123"
    await model.sendNewCode()
    #expect(transport.requests.count == 1)
    clock.advance(by: 60)
    await model.sendNewCode()
    #expect(transport.requests.count == 2)
    #expect(model.stage == .enterCode(email: "person@example.com"))
    #expect(model.codeNotice == "A new code is on its way.")
    #expect(model.code.isEmpty, "the old code's digits are cleared")
    #expect(model.newCodeWait(at: clock.date) == "You can ask for a new code in 60 seconds.")
  }

  @Test("a resend refused by the server keeps the code step and says why")
  func newCodeRefused() async {
    let (model, _, _) = await sent([.json(400, #"{"code":"something_new"}"#)])
    clock.advance(by: 60)
    await model.sendNewCode()
    #expect(model.stage == .enterCode(email: "person@example.com"))
    #expect(model.message == "The email could not be sent. Try again in a moment.")
    #expect(model.codeNotice == nil)
  }

  @Test("on the code step the per-address wait is the countdown alone, not a second notice")
  func newCodeWaitNotTwice() async {
    let wait = RecordingTransport.Reply.json(
      429, #"{"code":"over_email_send_rate_limit","msg":"For security purposes, you can only request this after 90 seconds."}"#)
    let (model, _, _) = await sent([wait])
    clock.advance(by: 60)
    await model.sendNewCode()
    #expect(model.limitNotice(at: clock.date) == nil)
    #expect(model.newCodeWait(at: clock.date) == "You can ask for a new code in 90 seconds.")
  }

  @Test("the per-address wait on the email step points to I have a code, counting down")
  func resendWaitOnEmailStep() async {
    let wait = RecordingTransport.Reply.json(
      429, #"{"code":"over_email_send_rate_limit","msg":"For security purposes, you can only request this after 42 seconds."}"#)
    let (model, _, _) = model([wait])
    model.email = "person@example.com"
    await model.sendEmail()
    #expect(model.stage == .enterEmail)
    #expect(
      model.limitNotice(at: clock.date)
        == "This address asked for a code, or signed in, a moment ago. If you have the code, use it with \"I have a code\"; otherwise ask for another in 42 seconds.")
    clock.advance(by: 42)
    #expect(model.limitNotice(at: clock.date) == "You can ask for a new code now.")
  }

  @Test("I have a code: straight to the code step for the typed address, no email sent")
  func haveCode() async throws {
    let (model, sessions, transport) = model([Self.wrongCode, Self.session])
    model.email = " person@example.com "
    model.haveCode()
    #expect(model.stage == .enterCode(email: "person@example.com"))
    #expect(model.codeBody == "Type the 6-digit code from the email Nett sent to person@example.com.")
    #expect(transport.requests.isEmpty)
    #expect(model.newCodeWait(at: clock.date) == nil, "Send a new code is available at once")
    model.code = "000001"
    await model.verifyCode()
    #expect(
      model.codeMessage
        == "That code did not work. It may be mistyped or more than 15 minutes old: check it, or send a new code.")
    model.code = "000000"
    await model.verifyCode()
    #expect(await sessions.state == .signedIn(userId: GoTrueSamples.userId, email: "person@example.com"))
  }

  @Test("I have a code needs the address first", arguments: ["", "person", "person@"])
  func haveCodeNeedsEmail(email: String) {
    let (model, _, _) = model([])
    model.email = email
    model.haveCode()
    #expect(model.stage == .enterEmail)
    #expect(model.message == "Enter the email address the code was sent to.")
  }

  @Test("Use a different email goes back, keeps the address typed, and forgets the code step")
  func differentEmail() async {
    let (model, _, _) = await sent([Self.wrongCode])
    model.code = "000001"
    await model.verifyCode()
    model.useDifferentEmail()
    #expect(model.stage == .enterEmail)
    #expect(model.email == "person@example.com")
    #expect(model.code.isEmpty)
    #expect(model.codeMessage == nil)
  }

  @Test("the email's link coming back on the code step signs in and leaves the code step")
  func linkOnCodeStep() async {
    let (model, sessions, transport) = await sent([Self.session])
    model.code = "12"
    #expect(await model.handle(url: URL(string: "https://nettledger.com/auth/confirm?token_hash=h1&type=email&via=app")!))
    #expect(KitJSON.object(transport.requests.last?.httpBody) == ["type": "email", "token_hash": "h1"])
    #expect(await sessions.state != .signedOut)
    #expect(model.stage == .enterEmail)
    #expect(model.code.isEmpty)
    #expect(model.emailSignIns == 1)
  }

  @Test("a link that fails is said at the top in code-mode words; the code step stays")
  func linkFailsOnCodeStep() async {
    let (model, _, _) = await sent([.json(403, #"{"code":"otp_expired"}"#)])
    _ = await model.handle(url: URL(string: "https://nett-ledger.vercel.app/auth/confirm?token_hash=h1&type=email&via=app")!)
    #expect(model.linkError == "That sign-in link has expired or was already used. Ask for a new code.")
    #expect(model.stage == .enterCode(email: "person@example.com"))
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

  @Test("a refused passkey says to sign in with an email code")
  func passkeyWording() async {
    let options = Shell.fixture("passkey-authentication-options")
    let (model, _, _) = model([.json(200, options), .json(400, #"{"code":"webauthn_verification_failed"}"#)])
    await model.signInWithPasskey(present: Shell.Sheet().assert)
    #expect(model.passkeyError == "No passkey worked for Nett. Sign in with an email code, then add a passkey.")
  }

  @Test("reset clears the code step for the next person")
  func reset() async {
    let (model, _, _) = await sent([])
    model.code = "123456"
    model.reset()
    #expect(model.stage == .enterEmail)
    #expect(model.email.isEmpty)
    #expect(model.code.isEmpty)
    #expect(model.newCodeWait(at: clock.date) == nil)
  }
}
