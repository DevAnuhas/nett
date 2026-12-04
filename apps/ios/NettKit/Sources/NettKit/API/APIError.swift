/// Every failure a `NettAPI` call reports (docs/ios/ARCHITECTURE.md §9). The server answers
/// `{ "error": { "code", "message" } }`; `init(serverCode:message:retryAfter:)` maps the code.
public enum APIError: Error, Equatable, Sendable {
  /// 401: the session is gone or the token was refused.
  case unauthorized
  /// 404.
  case notFound(String)
  /// 400: the server's message says what to fix.
  case invalidInput(String)
  /// 403, e.g. something the demo cannot do.
  case permissionDenied(String)
  /// 409: changed elsewhere, or already done.
  case conflict(String)
  /// 422: e.g. a statement no bank plug-in can read.
  case unsupported(String)
  /// 413.
  case payloadTooLarge(String)
  /// 429, with the `Retry-After` seconds when the server sent them.
  case rateLimited(retryAfter: Int?)
  /// 500 or anything unexpected from the server.
  case server(String)
  /// The app's server can't be reached as a whole, which is not a missing record: the function is
  /// not deployed (the gateway's own 404), a gateway error (502, 503, 504) or an Auth outage (503
  /// `unavailable`). Retryable and never a sign-out.
  case serviceUnavailable
  /// No connection (or it dropped).
  case offline
  /// The response did not decode: a bug, or a server newer than this app.
  case decoding(String)

  /// Maps the server's error `code` (§4.1). Unknown codes, `internal`, `unavailable` (an Auth outage,
  /// 503 with Retry-After: retryable, never a sign-out) and `method_not_allowed` (a
  /// client bug) become `.server`.
  public init(serverCode code: String, message: String, retryAfter: Int? = nil) {
    switch code {
    case "unauthorized": self = .unauthorized
    case "not_found": self = .notFound(message)
    case "invalid_input": self = .invalidInput(message)
    case "permission_denied": self = .permissionDenied(message)
    case "conflict": self = .conflict(message)
    case "unsupported": self = .unsupported(message)
    case "payload_too_large": self = .payloadTooLarge(message)
    case "rate_limited": self = .rateLimited(retryAfter: retryAfter)
    case "unavailable": self = .serviceUnavailable
    default: self = .server(message)
    }
  }

  /// One or two plain sentences for the person using the app. The server's own messages are
  /// written for people (they name the thing and what to do), so they are shown when present.
  public var userMessage: String {
    switch self {
    case .unauthorized:
      return "You're signed out. Sign in again to carry on."
    case .notFound(let message):
      return Self.prefer(message, or: "That isn't there any more. It may have changed on another device.")
    case .invalidInput(let message):
      return Self.prefer(message, or: "Something in that isn't right. Check it and try again.")
    case .permissionDenied(let message):
      return Self.prefer(message, or: "You can't do that here.")
    case .conflict(let message):
      return Self.prefer(message, or: "That changed in the meantime. Refresh and try again.")
    case .unsupported(let message):
      return Self.prefer(message, or: "Nett can't read that yet.")
    case .payloadTooLarge(let message):
      return Self.prefer(message, or: "That file is too big. Files can be up to 5 MB.")
    case .rateLimited(let retryAfter):
      guard let seconds = retryAfter, seconds > 0 else { return "Too many requests at once. Try again in a minute." }
      if seconds < 60 { return "Too many requests at once. Try again in \(seconds) \(seconds == 1 ? "second" : "seconds")." }
      let minutes = (seconds + 59) / 60
      return "Too many requests at once. Try again in \(minutes) \(minutes == 1 ? "minute" : "minutes")."
    case .server:
      return "Something went wrong on Nett's side. Your data is safe; try again in a moment."
    case .serviceUnavailable:
      return "Nett's server can't be reached right now. Your data is safe; try again in a little while."
    case .offline:
      return "You're offline. Check your connection and try again."
    case .decoding:
      return "This version of the app can't read Nett's answer. Update the app, then try again."
    }
  }

  /// True when trying the same call again later can succeed.
  public var isRetryable: Bool {
    switch self {
    case .offline, .rateLimited, .server, .serviceUnavailable: true
    default: false
    }
  }

  private static func prefer(_ message: String, or fallback: String) -> String {
    message.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? fallback : message
  }
}
