import Foundation
import Observation

/// The sign-in screen (docs/ios/ARCHITECTURE.md §3, §10.2): an email code (the primary path), a
/// passkey, or in `pkce` mode an email link. The wording is the web's (apps/web/src/lib/auth/
/// sign-in-mode.ts, messages.ts, components/auth/code-step.tsx) where the web says it. Owned by the
/// shell, not the screen: a link that comes back is handled whatever is on screen.
@MainActor
@Observable
public final class SignInModel {
  public enum Stage: Equatable, Sendable {
    case enterEmail
    /// `pkce` mode: the link went to this address.
    case sent(email: String)
    /// `code` mode: the code for this address, sent from here or brought with "I have a code".
    case enterCode(email: String)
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

  public let mode: EmailSignInMode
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
  /// A refusal in words (field-level on the email step, under the resend button after a send).
  public private(set) var message: String?
  /// A refused code or a failed check, under the code field.
  public private(set) var codeMessage: String?
  /// "A new code is on its way." after "Send a new code".
  public private(set) var codeNotice: String?
  public private(set) var passkeyError: String?
  /// A link that came back and did not work (expired, used, another iPhone, another email's link).
  public private(set) var linkError: String?
  /// Bumped after every successful email sign-in, by code or link.
  public private(set) var emailSignIns = 0
  /// Called after every successful email sign-in (the gate offers a passkey once).
  @ObservationIgnored public var onEmailSignIn: (@MainActor () -> Void)?
  private(set) var limit: Limit?
  private(set) var resendAvailableAt: Date?
  /// When this screen sent the code on the code step (nil: "I have a code"), to word a refusal.
  private(set) var codeSentAt: Date?
  private(set) var verifyLimitUntil: Date?
  private var codeDigits = ""
  /// The code last checked, so the field submits a complete code once (an edited one again).
  private var lastSubmittedCode: String?

  private let service: SignInService
  private let now: @Sendable () -> Date

  public init(service: SignInService, mode: EmailSignInMode, now: @escaping @Sendable () -> Date = { Date() }) {
    self.service = service
    self.mode = mode
    self.now = now
  }

  // MARK: Copy

  public static let title = "Sign in"
  public static let purpose = "Your bank SMS and statements, reconciled to the cent."
  public static let haveCodeLabel = "I have a code"
  public static let codeTitle = "Enter your code"
  public static let codeFieldLabel = "Code"
  public static let newCodeLabel = "Send a new code"
  public static let newCodeSent = "A new code is on its way."
  public static let differentEmailLabel = "Use a different email"
  public static let haveCodeNeedsEmail = "Enter the email address the code was sent to."

  /// In `code` mode the email is the screen's one prominent action and the passkey comes after
  /// "or", as on the web with codes on; in `pkce` mode the passkey leads (the link needs Safari).
  public var emailIsPrimary: Bool { mode == .code }
  /// "I have a code": only when the email carries one.
  public var offersHaveCode: Bool { mode == .code }

  public var sendLabel: String {
    switch mode {
    case .code: isSending ? "Sending your code" : "Email me a code"
    case .pkce: isSending ? "Sending your link" : "Email me a sign-in link"
    }
  }

  public var passkeyLabel: String { isPasskeyPending ? "Waiting for your passkey" : "Sign in with a passkey" }

  public var passkeyHint: String {
    switch mode {
    case .code: "Works once you have added a passkey after signing in with a code."
    case .pkce: "Works once you have added a passkey after signing in."
    }
  }

  public static let sentTitle = "Check your email"

  /// What to do with the link (`pkce` mode).
  public var sentBody: String {
    "Open the sign-in link from Nett on this iPhone within \(Self.linkMinutes) minutes; it works once. It opens in Safari first: tap Open when Safari asks to open Nett."
  }

  /// The code step's line under its title.
  public var codeBody: String? {
    guard case .enterCode(let address) = stage else { return nil }
    return codeSentAt == nil
      ? "Type the 6-digit code from the email Nett sent to \(address)."
      : "We sent a 6-digit code to \(address). It expires in \(Self.linkMinutes) minutes."
  }

  public var verifyLabel: String { isVerifying ? "Signing you in" : "Sign in" }

  // MARK: The email

  /// "Email me a code" (or "Email me a sign-in link").
  public func sendEmail() async {
    await send(to: email)
  }

  /// "Send the link again" (`pkce` mode), once the wait is over.
  public func resend() async {
    guard case .sent(let address) = stage, secondsUntilResend(at: now()) == 0 else { return }
    await send(to: address)
  }

  /// "Send a new code" on the code step, once the wait is over.
  public func sendNewCode() async {
    guard case .enterCode(let address) = stage, secondsUntilResend(at: now()) == 0 else { return }
    await send(to: address)
  }

  /// "I have a code": straight to the code step for the typed address (a code from an earlier
  /// email, or one asked for on the web).
  public func haveCode() {
    guard offersHaveCode, stage == .enterEmail else { return }
    guard let address = try? GoTrueClient.normalizedEmail(email) else {
      message = Self.haveCodeNeedsEmail
      return
    }
    message = nil
    codeSentAt = nil
    enterCodeStep(for: address)
  }

  /// Back to the email field, keeping what was typed.
  public func useDifferentEmail() {
    stage = .enterEmail
    message = nil
    clearCodeStep()
  }

  private func send(to address: String) async {
    guard !isSending else { return }
    isSending = true
    defer { isSending = false }
    let fromCodeStep = isOnCodeStep
    message = nil
    codeNotice = nil
    linkError = nil
    do {
      let request = try await service.sendEmail(to: address)
      limit = nil
      resendAvailableAt = now().addingTimeInterval(TimeInterval(Self.resendSeconds))
      switch mode {
      case .pkce:
        stage = .sent(email: request.email)
      case .code:
        codeSentAt = now()
        enterCodeStep(for: request.email)
        if fromCodeStep { codeNotice = Self.newCodeSent }
      }
    } catch {
      refused(error)
    }
  }

  private var isOnCodeStep: Bool {
    if case .enterCode = stage { return true }
    return false
  }

  private func enterCodeStep(for address: String) {
    clearCodeStep()
    stage = .enterCode(email: address)
  }

  private func clearCodeStep() {
    code = ""
    codeMessage = nil
    codeNotice = nil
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
      message = error.message(in: mode)
    }
  }

  /// Seconds before another email may be asked for (0 = now).
  public func secondsUntilResend(at date: Date) -> Int {
    guard let resendAvailableAt else { return 0 }
    return max(0, Int(resendAvailableAt.timeIntervalSince(date).rounded(.up)))
  }

  /// "Send the link again" / "Send again in 42 s" (`pkce` mode).
  public func resendLabel(at date: Date) -> String {
    if isSending { return "Sending your link" }
    let seconds = secondsUntilResend(at: date)
    return seconds == 0 ? "Send the link again" : "Send again in \(seconds) s"
  }

  /// "You can ask for a new code in 42 seconds." under "Send a new code" (nil once it may).
  public func newCodeWait(at date: Date) -> String? {
    AuthError.newCodeWaitMessage(seconds: secondsUntilResend(at: date))
  }

  /// The timed refusal of a send, counted down at `date` (nil when there is none). On the code
  /// step the per-address wait is the countdown under "Send a new code", so it is not said twice.
  public func limitNotice(at date: Date) -> String? {
    switch limit {
    case nil: return nil
    case .hourly: return AuthError.hourlyEmailLimit.message
    case .resend(let until):
      if isOnCodeStep { return nil }
      return AuthError.emailResendWait(seconds: Self.seconds(until: until, from: date)).message(in: mode)
    case .requests(let until):
      return AuthError.tooManyRequestsMessage(seconds: Self.seconds(until: until, from: date))
    }
  }

  private static func seconds(until: Date, from date: Date) -> Int {
    max(0, Int(until.timeIntervalSince(date).rounded(.up)))
  }

  // MARK: The code

  /// True when "Sign in" can check the code now: six digits, nothing in flight, no tries limit.
  public func canVerify(at date: Date) -> Bool {
    guard case .enterCode = stage, !isVerifying, EmailCode.isComplete(code) else { return false }
    return verifyLimitUntil.map { date >= $0 } ?? true
  }

  /// The field checks a complete code by itself, once per code (an edited code checks again).
  public func submitIfComplete() async {
    guard canVerify(at: now()), code != lastSubmittedCode else { return }
    await verifyCode()
  }

  /// "Sign in" on the code step.
  public func verifyCode() async {
    guard case .enterCode(let address) = stage, !isVerifying else { return }
    guard EmailCode.isComplete(code) else {
      codeMessage = AuthError.incompleteCode.message
      return
    }
    guard canVerify(at: now()) else { return }
    isVerifying = true
    defer { isVerifying = false }
    lastSubmittedCode = code
    codeMessage = nil
    codeNotice = nil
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
      codeMessage = AuthError.codeRejectedMessage(sentAt: codeSentAt, now: now())
    case .tooManyRequests(let seconds):
      verifyLimitUntil = now().addingTimeInterval(TimeInterval(seconds))
    default:
      codeMessage = error.message(in: mode)
    }
  }

  /// "Too many tries. Try again in 9 seconds.", counted down at `date` (nil when there is none).
  public func verifyLimitNotice(at date: Date) -> String? {
    verifyLimitUntil.map { AuthError.codeTriesMessage(seconds: Self.seconds(until: $0, from: date)) }
  }

  // MARK: Links

  /// True when `url` is a sign-in link of this build (the configured callback and sign-in link).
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
      linkError = error.message(in: mode)
    }
    return true
  }

  private func signedIn() {
    emailSignIns += 1
    stage = .enterEmail
    limit = nil
    codeSentAt = nil
    clearCodeStep()
    onEmailSignIn?()
  }

  // MARK: Passkey

  /// "Sign in with a passkey": options, the system sheet (`present`), verify. Cancelling stays
  /// quiet; anything else is said under the button.
  public func signInWithPasskey(
    present: PasskeyAccount.PresentAssertion
  ) async {
    guard !isPasskeyPending else { return }
    isPasskeyPending = true
    defer { isPasskeyPending = false }
    passkeyError = nil
    do {
      let challenge = try await service.passkeyOptions()
      let assertion = try await present(challenge.options)
      try await service.completePasskey(challengeId: challenge.challengeId, assertion: assertion)
    } catch {
      passkeyError = error.message(in: mode)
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
    isPasskeyPending = true
    defer { isPasskeyPending = false }
    do {
      try await service.completePasskey(challengeId: challenge.challengeId, assertion: assertion)
      passkeyError = nil
    } catch {
      passkeyError = error.message(in: mode)
    }
  }

  /// After sign-out: a clean screen for the next person.
  public func reset() {
    email = ""
    stage = .enterEmail
    message = nil
    passkeyError = nil
    linkError = nil
    limit = nil
    resendAvailableAt = nil
    codeSentAt = nil
    clearCodeStep()
  }
}
