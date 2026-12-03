import Foundation
import Observation

/// The sign-in screen (docs/ios/ARCHITECTURE.md §3, §10.2): a passkey, or an email link. The
/// wording is the web's (apps/web/src/lib/auth/sign-in-mode.ts, AuthError) where the web says it.
/// Owned by the shell, not the screen: a link that comes back is handled whatever is on screen.
@MainActor
@Observable
public final class SignInModel {
  public enum Stage: Equatable, Sendable {
    case enterEmail
    /// The link went to this address.
    case sent(email: String)
  }

  /// A refusal with a time on it: the notice counts down live (the web's LiveNotice).
  enum Limit: Equatable {
    case resend(until: Date)
    case requests(until: Date)
    case hourly
  }

  /// GoTrue's per-address wait between two links.
  public static let resendSeconds = 60
  /// A link works for 15 minutes (the web's CODE_LIFETIME_SECONDS).
  public static let linkMinutes = 15

  public var email = ""
  public private(set) var stage: Stage = .enterEmail
  public private(set) var isSending = false
  public private(set) var isPasskeyPending = false
  /// An email link is being exchanged for a session.
  public private(set) var isCompletingLink = false
  /// A refusal in words (field-level on the email step, under Resend on the sent step).
  public private(set) var message: String?
  public private(set) var passkeyError: String?
  /// A link that came back and did not work (expired, used, another iPhone).
  public private(set) var linkError: String?
  /// Bumped after every successful email-link sign-in (the shell offers a passkey once).
  public private(set) var emailSignIns = 0
  private(set) var limit: Limit?
  private(set) var resendAvailableAt: Date?

  private let service: SignInService
  private let mode: EmailLinkMode
  private let now: @Sendable () -> Date

  public init(service: SignInService, mode: EmailLinkMode, now: @escaping @Sendable () -> Date = { Date() }) {
    self.service = service
    self.mode = mode
    self.now = now
  }

  // MARK: Copy

  public static let title = "Sign in"
  public static let purpose = "Your bank SMS and statements, reconciled to the cent."
  public static let passkeyHint = "Works once you have added a passkey after signing in."
  public var sendLabel: String { isSending ? "Sending your link" : "Email me a sign-in link" }
  public var passkeyLabel: String { isPasskeyPending ? "Waiting for your passkey" : "Sign in with a passkey" }

  public static let sentTitle = "Check your email"

  /// What to do with the link, in the mode this build uses (§3.2).
  public var sentBody: String {
    switch mode {
    case .pkce:
      "Open the sign-in link from nett on this iPhone within \(Self.linkMinutes) minutes; it works once. It opens in Safari first: tap Open when Safari asks to open nett."
    case .tokenHash:
      "Open the sign-in link from nett on this iPhone within \(Self.linkMinutes) minutes; it works once and opens nett."
    }
  }

  // MARK: Email link

  /// "Email me a sign-in link".
  public func sendLink() async {
    await send(to: email)
  }

  /// "Send the link again", once the wait is over.
  public func resend() async {
    guard case .sent(let address) = stage, secondsUntilResend(at: now()) == 0 else { return }
    await send(to: address)
  }

  /// Back to the email field, keeping what was typed.
  public func useDifferentEmail() {
    stage = .enterEmail
    message = nil
  }

  private func send(to address: String) async {
    guard !isSending else { return }
    isSending = true
    defer { isSending = false }
    message = nil
    linkError = nil
    do {
      let request = try await service.sendEmailLink(to: address)
      stage = .sent(email: request.email)
      limit = nil
      resendAvailableAt = now().addingTimeInterval(TimeInterval(Self.resendSeconds))
    } catch {
      refused(error)
    }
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

  /// Seconds before another link may be asked for (0 = now).
  public func secondsUntilResend(at date: Date) -> Int {
    guard let resendAvailableAt else { return 0 }
    return max(0, Int(resendAvailableAt.timeIntervalSince(date).rounded(.up)))
  }

  /// "Send the link again" / "Send again in 42 s".
  public func resendLabel(at date: Date) -> String {
    if isSending { return "Sending your link" }
    let seconds = secondsUntilResend(at: date)
    return seconds == 0 ? "Send the link again" : "Send again in \(seconds) s"
  }

  /// The timed refusal, counted down at `date` (nil when there is none).
  public func limitNotice(at date: Date) -> String? {
    switch limit {
    case nil: nil
    case .hourly: AuthError.hourlyEmailLimit.message
    case .resend(let until):
      AuthError.resendWaitMessage(seconds: max(0, Int(until.timeIntervalSince(date).rounded(.up))))
    case .requests(let until):
      AuthError.tooManyRequestsMessage(seconds: max(0, Int(until.timeIntervalSince(date).rounded(.up))))
    }
  }

  /// True when `url` is a sign-in link of this build (the configured callback and confirm URLs).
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
        emailSignIns += 1
        stage = .enterEmail
        limit = nil
      }
    } catch {
      linkError = error.message
    }
    return true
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
    limit = nil
    resendAvailableAt = nil
  }
}
