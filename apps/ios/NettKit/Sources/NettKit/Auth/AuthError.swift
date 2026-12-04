import Foundation

/// Every way sign-in can fail, in words a person understands. The wording follows the web
/// (apps/web/src/lib/auth/messages.ts): `message` is the email-link wording (`pkce` mode, and every
/// signed-in screen), `message(in: .code)` the email-code wording. Server text is never shown:
/// GoTrue's `msg` is read only to tell its two email limits apart.
public enum AuthError: Error, Equatable, Sendable {
  case invalidEmail
  /// The same address asked again within GoTrue's 60 s: the seconds it said to wait.
  case emailResendWait(seconds: Int)
  /// The project-wide hourly mailer limit.
  case hourlyEmailLimit
  /// Too many requests from this IP (GoTrue's token bucket): seconds until one more is allowed.
  case tooManyRequests(retryAfter: Int)
  case emailNotAllowed
  case emailNotSent
  /// The link (code or token hash) was wrong, expired or already used: GoTrue does not say which.
  case linkExpired
  /// An email link this iPhone did not ask for: nothing pending, the other mode's link shape, or a
  /// link that signed in another address than the one it was sent to.
  case linkFromAnotherDevice
  /// An email link arrived while someone is signed in: a link never switches accounts.
  case alreadySignedIn
  /// A code that is not six digits: refused before any request.
  case incompleteCode
  /// GoTrue refused the code (403 `otp_expired`): wrong, expired or used, it does not say which.
  /// The sign-in screen words it from when it sent the code.
  case codeRejected
  /// A link on the sign-in path for another kind of email (`recovery`, `invite`, `email_change`):
  /// never verified, so it gives no session.
  case linkNotForSignIn
  /// The sign-in link of an email asked for on the web (no `via=app`): never verified here, so it
  /// gives no session.
  case linkForWeb
  /// The person closed the passkey sheet (or a background AutoFill request ended): stay quiet.
  case passkeyCancelled
  case noPasskey
  case passkeyChallengeExpired
  case passkeyAlreadyAdded
  /// The iPhone cannot make passkeys (no passcode, or iCloud Keychain off).
  case passkeyUnavailable
  case passkeyNotAdded
  /// A passkey name that is empty or longer than 120 characters.
  case invalidName
  /// The refresh token was refused (400/401): this phone is signed out.
  case sessionExpired
  /// A signed-in call was refused (401): sign in again before trying.
  case unauthorized
  /// No session at all.
  case signedOut
  /// The Keychain refused the session (a signing or entitlement problem).
  case storageFailed
  case offline
  /// A request the caller cancelled: stay quiet.
  case cancelled
  case server(status: Int, code: String?)
  case invalidResponse

  /// Seconds GoTrue's per-IP limiter needs before one more /otp or /verify (5 min / 30 requests),
  /// used when the response has no `Retry-After` (as the web does).
  public static let requestsRetrySeconds = 10

  /// What to show, or nil when the right thing is to show nothing.
  public var message: String? {
    switch self {
    case .invalidEmail: "Enter an email address, like you@example.com."
    case .emailResendWait(let seconds): Self.resendWaitMessage(seconds: seconds)
    case .hourlyEmailLimit:
      "Nett can only send a few sign-in emails an hour right now. Try again within the hour, or use a passkey."
    case .tooManyRequests(let seconds): Self.tooManyRequestsMessage(seconds: seconds)
    case .emailNotAllowed: "This email cannot sign in here."
    case .emailNotSent: "The email could not be sent. Try again in a moment."
    case .linkExpired: "That sign-in link has expired or was already used. Ask for a new link."
    case .linkFromAnotherDevice: "Open the link on the iPhone that asked for it."
    case .alreadySignedIn: "You're already signed in. To use another account, sign out first."
    case .incompleteCode: "Enter the 6-digit code from the email."
    case .codeRejected: Self.codeDidNotWork
    case .linkNotForSignIn: "That link isn't for signing in, so Nett can't use it here. To sign in, ask for a new link."
    case .linkForWeb: "That sign-in link is for the web, so Nett can't use it here. To sign in here, ask for a new link."
    case .passkeyCancelled, .cancelled: nil
    case .noPasskey: "No passkey worked for Nett. Sign in with an email link, then add a passkey."
    case .passkeyChallengeExpired: "That took too long. Try the passkey again."
    case .passkeyAlreadyAdded: "This iPhone already has a passkey for Nett."
    case .passkeyUnavailable:
      "This iPhone cannot make a passkey yet. Turn on a passcode and iCloud Keychain in Settings."
    case .passkeyNotAdded: "The passkey was not added. Try again."
    case .invalidName: "Give the passkey a name of up to 120 characters."
    case .sessionExpired: "You were signed out. Sign in again."
    case .unauthorized: "Sign in again to do that."
    case .signedOut: "Sign in first."
    case .storageFailed: "Nett could not keep you signed in on this iPhone. Try again."
    case .offline: "No connection. Check you're online and try again."
    case .server, .invalidResponse: "Sign-in did not work. Try again."
    }
  }

  /// The words for the screen in `mode`. With email codes, the email carries a code and a link, so
  /// what to do next is "a new code" or "I have a code" (the web's codes-on wording).
  public func message(in mode: EmailSignInMode) -> String? {
    guard mode == .code else { return message }
    switch self {
    case .emailResendWait(let seconds): return Self.codeResendWaitMessage(seconds: seconds)
    case .linkExpired: return "That sign-in link has expired or was already used. Ask for a new code."
    case .linkFromAnotherDevice:
      return "Sign-in links only work on the iPhone that asked for them. Type the 6-digit code from the email instead, with \"I have a code\"."
    case .linkNotForSignIn: return "That link isn't for signing in, so Nett can't use it here. To sign in, ask for a new code."
    case .noPasskey: return "No passkey worked for Nett. Sign in with an email code, then add a passkey."
    default: return message
    }
  }

  /// The web's per-address wait with codes on: an email may be on its way, or the address just
  /// signed in (GoTrue counts that too).
  public static func codeResendWaitMessage(seconds: Int) -> String {
    seconds <= 0
      ? "You can ask for a new code now."
      : "This address asked for a code, or signed in, a moment ago. If you have the code, use it with \"I have a code\"; otherwise ask for another in \(inSeconds(seconds))."
  }

  /// The code step's resend countdown (under "Send a new code").
  public static func newCodeWaitMessage(seconds: Int) -> String? {
    seconds <= 0 ? nil : "You can ask for a new code in \(inSeconds(seconds))."
  }

  /// A refused code, worded from what this iPhone knows: when it sent the code (nil when the
  /// person brought a code with "I have a code").
  public static func codeRejectedMessage(sentAt: Date?, now: Date) -> String {
    guard let sentAt else { return codeDidNotWork }
    return EmailCode.hasExpired(sentAt: sentAt, now: now)
      ? "That code has expired. Send a new code."
      : "That code is not right. Check the latest email from Nett and try again."
  }

  /// A refused code when nothing says when it was sent.
  static let codeDidNotWork =
    "That code did not work. It may be mistyped or more than 15 minutes old: check it, or send a new code."

  /// Too many code tries from here, counted down (the web's verify limit).
  public static func codeTriesMessage(seconds: Int) -> String {
    seconds <= 0 ? "You can try the code again now." : "Too many tries. Try again in \(inSeconds(seconds))."
  }

  /// The resend countdown, one second at a time (the web counts the real seconds down).
  public static func resendWaitMessage(seconds: Int) -> String {
    seconds <= 0
      ? "You can ask for a new link now."
      : "A sign-in link was sent to this address a moment ago. Use it, or ask for another in \(inSeconds(seconds))."
  }

  public static func tooManyRequestsMessage(seconds: Int) -> String {
    seconds <= 0
      ? "You can try again now."
      : "Too many tries from here just now. Try again in \(inSeconds(seconds))."
  }

  private static func inSeconds(_ seconds: Int) -> String {
    "\(seconds) \(seconds == 1 ? "second" : "seconds")"
  }
}

/// Which call failed: the same GoTrue refusal means different things in different places.
public enum AuthOperation: Sendable, Equatable {
  /// `POST /otp`: a code or a link.
  case sendEmail
  /// Finishing a link: the PKCE exchange or the token hash.
  case completeEmailLink
  /// `POST /verify` with the typed code.
  case verifyCode
  case refresh
  case passkeySignIn
  case passkeyRegistration
  /// Signed-in account calls: list, rename and delete passkeys, sign out.
  case account
}

/// A GoTrue refusal as it arrived: status, error code and message (never shown).
public struct GoTrueFailure: Equatable, Sendable {
  public let status: Int
  public let code: String?
  public let message: String?
  public let retryAfter: Int?

  public init(status: Int, code: String?, message: String?, retryAfter: Int? = nil) {
    self.status = status
    self.code = code
    self.message = message
    self.retryAfter = retryAfter
  }

  /// Reads GoTrue's error bodies, as auth-js does: the code from `code` (when a string: API
  /// version 2024-01-01), else `error_code` (legacy), else OAuth's `error`; the message from
  /// `msg`, `message`, `error_description` or `error`. Anything unreadable leaves them nil.
  public init(status: Int, body: Data, retryAfter: Int? = nil) {
    let object = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any] ?? [:]
    func string(_ key: String) -> String? {
      (object[key] as? String).flatMap { $0.isEmpty ? nil : $0 }
    }
    self.init(
      status: status,
      code: string("code") ?? string("error_code") ?? string("error"),
      message: string("msg") ?? string("message") ?? string("error_description") ?? string("error"),
      retryAfter: retryAfter)
  }
}

extension AuthError {
  /// GoTrue's "For security purposes, you can only request this after N seconds."
  static func resendSeconds(in message: String) -> Int? {
    let pattern = /only request this after (\d+) seconds?/
    guard let match = message.firstMatch(of: pattern), let seconds = Int(match.1) else { return nil }
    return max(1, seconds)
  }

  /// The mapping table (tested row by row). Read from GoTrue's responses as the web reads them
  /// (apps/web/src/lib/auth/limits.ts) plus the PKCE, refresh and passkey refusals.
  public init(_ failure: GoTrueFailure, during operation: AuthOperation) {
    let code = failure.code
    let status = failure.status
    if status >= 500 {
      self = .server(status: status, code: code)
      return
    }
    switch operation {
    case .sendEmail:
      self = Self.sendFailure(failure)
    case .completeEmailLink:
      if status == 429 || code == "over_request_rate_limit" {
        self = .tooManyRequests(retryAfter: failure.retryAfter ?? Self.requestsRetrySeconds)
      } else if (400..<500).contains(status) {
        // otp_expired (403), flow_state_not_found (404), flow_state_expired, bad_code_verifier:
        // wrong, expired and used links look the same, as they do to the web.
        self = .linkExpired
      } else {
        self = .server(status: status, code: code)
      }
    case .verifyCode:
      if status == 429 || code == "over_request_rate_limit" {
        self = .tooManyRequests(retryAfter: failure.retryAfter ?? Self.requestsRetrySeconds)
      } else if status == 403 || code == "otp_expired" {
        // Wrong, expired and used codes look the same (the web's verifyFailureOf).
        self = .codeRejected
      } else {
        self = .server(status: status, code: code)
      }
    case .refresh:
      if status == 400 || status == 401 {
        self = .sessionExpired
      } else if status == 429 {
        self = .tooManyRequests(retryAfter: failure.retryAfter ?? Self.requestsRetrySeconds)
      } else {
        self = .server(status: status, code: code)
      }
    case .passkeySignIn, .passkeyRegistration:
      if code == "webauthn_challenge_expired" {
        self = .passkeyChallengeExpired
      } else if status == 429 {
        self = .tooManyRequests(retryAfter: failure.retryAfter ?? Self.requestsRetrySeconds)
      } else if operation == .passkeyRegistration && status == 401 {
        self = .unauthorized
      } else if (400..<500).contains(status) {
        self = operation == .passkeySignIn ? .noPasskey : .passkeyNotAdded
      } else {
        self = .server(status: status, code: code)
      }
    case .account:
      if status == 401 {
        self = .unauthorized
      } else if status == 429 {
        self = .tooManyRequests(retryAfter: failure.retryAfter ?? Self.requestsRetrySeconds)
      } else {
        self = .server(status: status, code: code)
      }
    }
  }

  private static func sendFailure(_ failure: GoTrueFailure) -> AuthError {
    switch failure.code {
    case "over_request_rate_limit":
      return .tooManyRequests(retryAfter: failure.retryAfter ?? requestsRetrySeconds)
    case "email_address_invalid", "validation_failed":
      return .invalidEmail
    case "signup_disabled", "otp_disabled", "email_provider_disabled", "email_address_not_authorized":
      return .emailNotAllowed
    default:
      break
    }
    if failure.code == "over_email_send_rate_limit" || failure.status == 429 {
      // One code for two limits: "after N seconds" is the per-address one, anything else hourly.
      if let seconds = failure.message.flatMap(resendSeconds(in:)) {
        return .emailResendWait(seconds: seconds)
      }
      return .hourlyEmailLimit
    }
    return .emailNotSent
  }

  /// A transport failure (no HTTP response) as an auth error.
  public init(_ transport: TransportError) {
    switch transport {
    case .cancelled: self = .cancelled
    case .offline, .timedOut, .notHTTP, .failed: self = .offline
    }
  }

  /// `ASAuthorizationError.Code` raw values, so the mapping is testable without a device.
  public enum AuthorizationErrorCode {
    public static let canceled = 1001
    public static let notInteractive = 1005
    public static let matchedExcludedCredential = 1006
    public static let deviceNotConfiguredForPasskeyCreation = 1010
  }

  /// What a failed passkey sheet means. Cancelling, and a background AutoFill request that ends
  /// without the person choosing (not interactive), stay quiet (#24).
  public init(authorizationErrorCode code: Int, registering: Bool) {
    switch code {
    case AuthorizationErrorCode.canceled, AuthorizationErrorCode.notInteractive:
      self = .passkeyCancelled
    case AuthorizationErrorCode.matchedExcludedCredential:
      self = .passkeyAlreadyAdded
    case AuthorizationErrorCode.deviceNotConfiguredForPasskeyCreation:
      self = .passkeyUnavailable
    default:
      self = registering ? .passkeyNotAdded : .noPasskey
    }
  }
}
