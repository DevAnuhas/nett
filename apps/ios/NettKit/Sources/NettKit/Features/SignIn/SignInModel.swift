import Foundation
import Observation

/// The sign-in screen (docs/ios/ARCHITECTURE.md §3, §10.2): an email sign-in link (the one
/// prominent action), a passkey after "or", and on "Check your email" the 6-digit code as the
/// secondary path. There is no mode: the same screen is right before the Resend cutover (the email
/// has only a link) and after it (the branded email adds the code), with no rebuild. The wording
/// is the web's (apps/web/src/lib/auth/sign-in-mode.ts, messages.ts, components/auth/code-step.tsx)
/// where the web says it. Owned by the shell, not the screen: a link that comes back is handled
/// whatever is on screen.
@MainActor
@Observable
public final class SignInModel {
  public enum Stage: Equatable, Sendable {
    case enterEmail
    /// "Check your email": the email went to this address. Its link signs in; so does its 6-digit
    /// code, typed here, when the email shows one.
    case sent(email: String)
  }

  /// A refusal with a time on it: the notice counts down live (the web's LiveNotice).
  enum Limit: Equatable {
    case resend(until: Date)
    case requests(until: Date)
    case hourly
  }

  /// GoTrue's per-address wait between two emails.
  public static let resendSeconds = 60
  /// A link or code works for 15 minutes (the web's CODE_LIFETIME_SECONDS).
  public static let linkMinutes = Int(EmailCode.lifetime / 60)

  public var email = ""
  /// The code field. Only its digits are kept, at most six: "123 456", "123-456" and a pasted
  /// "Your code: 123456" all read "123456".
  public var code: String {
    get { codeDigits }
    set { codeDigits = EmailCode.normalized(newValue) }
  }
  public private(set) var stage: Stage = .enterEmail
  public private(set) var isSending = false
  public private(set) var isVerifying = false
  public private(set) var isPasskeyPending = false
  /// An email link is being exchanged for a session.
  public private(set) var isCompletingLink = false
  /// A refusal in words (field-level on the email step, under "Send the link again" after a send).
  public private(set) var message: String?
  /// A refused code or a failed check, under the code field.
  public private(set) var codeMessage: String?
  public private(set) var passkeyError: String?
  /// A link that came back and did not work (expired, used, another iPhone, another email's link,
  /// a link asked for on the web).
  public private(set) var linkError: String?
  /// "Explore the demo" is signing in.
  public private(set) var isEnteringDemo = false
  /// A sign-in is under way: an email going out, a code being checked, a passkey, a link being
  /// finished or the demo opening. Every other way in waits until it ends, so two sign-ins never
  /// run at once (UX audit, 9 Dec 2026: "Email me a sign-in link" could start while the demo was opening).
  public var isBusy: Bool {
    isSending || isVerifying || isPasskeyPending || isCompletingLink || isEnteringDemo
  }
  /// A signed-out screen already being used for another sign-in.
  var hasActiveAttempt: Bool {
    !email.isEmpty || stage != .enterEmail || isSending || isVerifying || isPasskeyPending ||
      isCompletingLink || isEnteringDemo
  }
  /// Why the demo did not open, under its button.
  public private(set) var demoError: String?
  /// Bumped after every successful email sign-in, by link or code.
  public private(set) var emailSignIns = 0
  /// Bumped after every email that went out from here (the success haptic), not when "Check your
  /// email" comes back after a relaunch.
  public private(set) var emailsSent = 0
  /// Called after every successful email sign-in (the gate offers a passkey once).
  @ObservationIgnored public var onEmailSignIn: (@MainActor () -> Void)?
  private(set) var limit: Limit?
  private(set) var resendAvailableAt: Date?
  /// When the email on "Check your email" was sent, to word a refused code.
  private(set) var sentAt: Date?
  private(set) var verifyLimitUntil: Date?
  private var codeDigits = ""
  /// The code last checked, so the field submits a complete code once (an edited one again).
  private var lastSubmittedCode: String?
  /// This launch already looked for an email sent before Nett was closed.
  private var lookedForSentEmail = false

  private let service: SignInService
  private let now: @Sendable () -> Date

  public init(service: SignInService, now: @escaping @Sendable () -> Date = { Date() }) {
    self.service = service
    self.now = now
  }

  // MARK: Copy

  public static let title = "Sign in"
  public static let purpose = "Your bank SMS and statements, reconciled to the cent."
  public static let passkeyHint = "Works once you have added a passkey after signing in."
  public static let sentTitle = "Check your email"
  /// What to do with the link, true before and after the cutover: today it opens in Safari first,
  /// which hands it to Nett; the branded email's link opens Nett directly.
  public static let sentBody =
    "Open the sign-in link from Nett on this iPhone within \(linkMinutes) minutes; it works once. If Safari opens first, tap Open when it asks to open Nett."
  public static let openMailLabel = "Open Mail"
  /// The code path's lead line on "Check your email" (proposed, for the owner).
  public static let codeHint = "Or type the 6-digit code if your email shows one"
  public static let codeFieldLabel = "Code"
  public static let codePlaceholder = "6-digit code"
  public static let differentEmailLabel = "Use a different email"

  /// "Explore the demo" and the line under it: the web's words (components/auth/demo-entry.tsx).
  public static let demoLabel = "Explore the demo"
  public static let demoNote = "A sample workspace with invented banks, merchants and people. It resets every night."

  public static func sentTo(_ address: String) -> String { "Link sent to \(address)" }

  public static let sendTitle = "Email me a sign-in link"
  public static let sendingTitle = "Sending your link"
  public static let passkeyPendingTitle = "Waiting for your passkey"
  public static let verifyingTitle = "Signing you in"
  public static let resendTitle = "Send the link again"

  public var sendLabel: String { isSending ? Self.sendingTitle : Self.sendTitle }
  public var passkeyLabel: String { isPasskeyPending ? Self.passkeyPendingTitle : "Sign in with a passkey" }
  public var verifyLabel: String { isVerifying ? Self.verifyingTitle : "Sign in" }

  /// The code's "Sign in" shows once the field holds six digits (or a check is under way): until
  /// then the code path is the hint and the field, and the link stays the way in.
  public var showsVerifyButton: Bool { EmailCode.isComplete(code) || isVerifying }

  // MARK: The email

  /// "Email me a sign-in link".
  public func sendEmail() async {
    await send(to: email)
  }

  /// "Send the link again", once the wait is over. The new email brings a new link (and a new code
  /// once codes are sent); the code typed so far is cleared.
  public func resend() async {
    guard case .sent(let address) = stage, secondsUntilResend(at: now()) == 0 else { return }
    await send(to: address)
  }

  /// "Check your email" again after a relaunch: when this iPhone sent a sign-in email in the last
  /// 15 minutes and Nett was closed meanwhile (the person went to Mail), the step comes back for
  /// that address, so the email's code can still be typed and the resend countdown goes on from
  /// the send. Nothing is sent. Once per launch, and never over an address being typed, a send,
  /// or a link being finished.
  public func resumeSentEmail() async {
    guard !lookedForSentEmail else { return }
    lookedForSentEmail = true
    guard stage == .enterEmail, email.isEmpty else { return }
    let signIns = emailSignIns
    guard let sent = await service.sentEmail() else { return }
    guard stage == .enterEmail, email.isEmpty, !isSending, !isCompletingLink, emailSignIns == signIns else {
      return
    }
    email = sent.email
    sentAt = sent.sentAt
    resendAvailableAt = sent.sentAt.addingTimeInterval(TimeInterval(Self.resendSeconds))
    clearCode()
    stage = .sent(email: sent.email)
  }

  /// Back to the email field, keeping what was typed.
  public func useDifferentEmail() {
    stage = .enterEmail
    message = nil
    sentAt = nil
    clearCode()
  }

  private func send(to address: String) async {
    guard !isBusy else { return }
    isSending = true
    defer { isSending = false }
    message = nil
    linkError = nil
    do {
      let request = try await service.sendEmail(to: address)
      let at = now()
      limit = nil
      resendAvailableAt = at.addingTimeInterval(TimeInterval(Self.resendSeconds))
      sentAt = at
      clearCode()
      stage = .sent(email: request.email)
      emailsSent += 1
    } catch {
      refused(error)
    }
  }

  private func clearCode() {
    code = ""
    codeMessage = nil
    verifyLimitUntil = nil
    lastSubmittedCode = nil
  }

  private func refused(_ error: AuthError) {
    let at = now()
    switch error {
    case .emailResendWait(let seconds):
      limit = .resend(until: at.addingTimeInterval(TimeInterval(seconds)))
      resendAvailableAt = at.addingTimeInterval(TimeInterval(seconds))
    case .tooManyRequests(let seconds):
      limit = .requests(until: at.addingTimeInterval(TimeInterval(seconds)))
      resendAvailableAt = at.addingTimeInterval(TimeInterval(seconds))
    case .hourlyEmailLimit:
      limit = .hourly
    default:
      limit = nil
      message = error.message
    }
  }

  /// Seconds before another email may be asked for (0 = now).
  public func secondsUntilResend(at date: Date) -> Int {
    guard let resendAvailableAt else { return 0 }
    return Self.seconds(until: resendAvailableAt, from: date)
  }

  /// "Send the link again" / "Send again in 42 s".
  public func resendLabel(at date: Date) -> String {
    if isSending { return Self.sendingTitle }
    let seconds = secondsUntilResend(at: date)
    return seconds == 0 ? Self.resendTitle : "Send again in \(seconds) s"
  }

  /// The timed refusal of a send, counted down at `date` (nil when there is none): the D-046
  /// wording, which matters while production sends only a few sign-in emails an hour.
  public func limitNotice(at date: Date) -> String? {
    switch limit {
    case nil: nil
    case .hourly: AuthError.hourlyEmailLimit.message
    case .resend(let until): AuthError.resendWaitMessage(seconds: Self.seconds(until: until, from: date))
    case .requests(let until): AuthError.tooManyRequestsMessage(seconds: Self.seconds(until: until, from: date))
    }
  }

  private static func seconds(until: Date, from date: Date) -> Int {
    max(0, Int(until.timeIntervalSince(date).rounded(.up)))
  }

  // MARK: The code (secondary, on "Check your email")

  /// True when "Sign in" can check the code now: six digits, nothing in flight, no tries limit.
  public func canVerify(at date: Date) -> Bool {
    guard case .sent = stage, !isVerifying, EmailCode.isComplete(code) else { return false }
    return verifyLimitUntil.map { date >= $0 } ?? true
  }

  /// The field checks a complete code by itself, once per code (an edited code checks again).
  public func submitIfComplete() async {
    guard canVerify(at: now()), code != lastSubmittedCode else { return }
    await verifyCode()
  }

  /// "Sign in" under the code field.
  public func verifyCode() async {
    guard case .sent(let address) = stage, !isBusy else { return }
    guard EmailCode.isComplete(code) else {
      codeMessage = AuthError.incompleteCode.message
      return
    }
    guard canVerify(at: now()) else { return }
    isVerifying = true
    defer { isVerifying = false }
    lastSubmittedCode = code
    codeMessage = nil
    linkError = nil
    do {
      try await service.verifyCode(code, email: address)
      signedIn()
    } catch {
      codeRefused(error)
    }
  }

  private func codeRefused(_ error: AuthError) {
    switch error {
    case .codeRejected:
      codeMessage = AuthError.codeRejectedMessage(sentAt: sentAt, now: now())
    case .tooManyRequests(let seconds):
      verifyLimitUntil = now().addingTimeInterval(TimeInterval(seconds))
    default:
      codeMessage = error.message
    }
  }

  /// "Too many tries. Try again in 9 seconds.", counted down at `date` (nil when there is none).
  public func verifyLimitNotice(at date: Date) -> String? {
    verifyLimitUntil.map { AuthError.codeTriesMessage(seconds: Self.seconds(until: $0, from: date)) }
  }

  // MARK: Links

  /// True when `url` is a sign-in link (either shape, or one refused in words).
  public func isSignInLink(_ url: URL) -> Bool {
    service.isSignInLink(url)
  }

  /// Handles a URL the app was opened with. False when it is not a sign-in link (the shell routes
  /// it elsewhere); true when it was one, whether or not it worked.
  public func handle(url: URL) async -> Bool {
    guard isSignInLink(url) else { return false }
    isCompletingLink = true
    defer { isCompletingLink = false }
    do {
      if try await service.handle(url) {
        linkError = nil
        signedIn()
      }
    } catch {
      linkError = error.message
    }
    return true
  }

  private func signedIn() {
    emailSignIns += 1
    stage = .enterEmail
    limit = nil
    sentAt = nil
    clearCode()
    onEmailSignIn?()
  }

  // MARK: The demo

  /// "Explore the demo": the shared sample workspace, signed into without a password. It is not an
  /// email sign-in, so no passkey is offered after it (a passkey on the demo would sign strangers in,
  /// and the demo refuses them anyway).
  public func exploreDemo() async {
    guard !isBusy else { return }
    isEnteringDemo = true
    defer { isEnteringDemo = false }
    demoError = nil
    linkError = nil
    do {
      try await service.signInDemo()
      stage = .enterEmail
      message = nil
      limit = nil
      sentAt = nil
      clearCode()
    } catch {
      demoError = error.message
    }
  }

  // MARK: Passkey

  /// "Sign in with a passkey": options, the system sheet (`present`), verify. Cancelling stays
  /// quiet; anything else is said under the button.
  public func signInWithPasskey(
    present: PasskeyAccount.PresentAssertion
  ) async {
    guard !isBusy else { return }
    isPasskeyPending = true
    defer { isPasskeyPending = false }
    passkeyError = nil
    do {
      let challenge = try await service.passkeyOptions()
      let assertion = try await present(challenge.options)
      try await service.completePasskey(challengeId: challenge.challengeId, assertion: assertion)
    } catch {
      passkeyError = error.message
    }
  }

  /// The passkey suggestion on the email field (AutoFill-assisted). Until a passkey is chosen
  /// everything stays quiet (#24): no options, no suggestion, a dismissed bar. Once one was
  /// chosen, a refusal is said like the button's.
  public func autoFillPasskey(
    present: PasskeyAccount.PresentAssertion
  ) async {
    let challenge: PasskeyChallenge<PasskeyRequestOptions>
    let assertion: PasskeyAssertion
    do {
      challenge = try await service.passkeyOptions()
      assertion = try await present(challenge.options)
    } catch {
      return
    }
    // Chosen while another sign-in was already under way: that one goes on alone.
    guard !isBusy else { return }
    isPasskeyPending = true
    defer { isPasskeyPending = false }
    do {
      try await service.completePasskey(challengeId: challenge.challengeId, assertion: assertion)
      passkeyError = nil
    } catch {
      passkeyError = error.message
    }
  }

  /// After sign-out: a clean screen for the next person.
  public func reset() {
    email = ""
    stage = .enterEmail
    message = nil
    passkeyError = nil
    linkError = nil
    demoError = nil
    limit = nil
    resendAvailableAt = nil
    sentAt = nil
    clearCode()
  }
}
