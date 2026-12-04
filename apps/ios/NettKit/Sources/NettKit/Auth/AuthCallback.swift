import Foundation

/// An email sign-in link coming back to the app (docs/ios/ARCHITECTURE.md §3.2). Any app or web
/// page can open a `nett://` URL, so parsing is strict: the exact scheme, host and path, no user,
/// password or port, every parameter at most once, values in their expected alphabet. Anything
/// else is not a callback (`nil`), and nothing from the URL is ever shown to the person.
public enum AuthCallback: Sendable, Equatable {
  /// `nett://auth/callback?code=…`: exchange with the pending PKCE verifier.
  case code(String)
  /// `https://nett-ledger.vercel.app/auth/app/confirm?token_hash=…&type=magiclink`.
  case tokenHash(String, type: EmailLinkType)
  /// GoTrue redirected with an error (`error`, `error_code`, `error_description`).
  case failure(AuthCallbackFailure)

  public static let appCallbackURL = URL(string: "nett://auth/callback")!
  public static let webConfirmURL = URL(string: "https://nett-ledger.vercel.app/auth/app/confirm")!

  /// Longer than any real callback; a guard against absurd inputs.
  static let maxURLLength = 4096
  /// GoTrue's auth codes are UUIDs and token hashes hex; this leaves room without letting
  /// anything but URL-safe tokens through.
  static let maxTokenLength = 512

  public init?(
    url: URL, appCallback: URL = AuthCallback.appCallbackURL,
    webConfirm: URL = AuthCallback.webConfirmURL
  ) {
    guard url.absoluteString.count <= Self.maxURLLength,
      let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
      parts.user == nil, parts.password == nil, parts.port == nil
    else { return nil }
    if Self.sameEndpoint(parts, appCallback) {
      guard let callback = Self.appCallback(parts) else { return nil }
      self = callback
    } else if Self.sameEndpoint(parts, webConfirm), parts.scheme?.lowercased() == "https" {
      guard let callback = Self.webConfirm(parts) else { return nil }
      self = callback
    } else {
      return nil
    }
  }

  /// Scheme and host compare case-insensitively (RFC 3986); the path exactly.
  private static func sameEndpoint(_ parts: URLComponents, _ expected: URL) -> Bool {
    guard let scheme = parts.scheme?.lowercased(), let host = parts.host?.lowercased(),
      let want = URLComponents(url: expected, resolvingAgainstBaseURL: false)
    else { return false }
    return scheme == want.scheme?.lowercased() && host == want.host?.lowercased()
      && parts.percentEncodedPath == want.percentEncodedPath
  }

  private static func appCallback(_ parts: URLComponents) -> AuthCallback? {
    guard let query = Parameters(parts.percentEncodedQuery),
      let fragment = Parameters(parts.percentEncodedFragment)
    else { return nil }
    // An error anywhere wins: never sign in from a URL that also reports a failure.
    if let failure = AuthCallbackFailure(query) ?? AuthCallbackFailure(fragment) {
      return .failure(failure)
    }
    guard fragment.isEmpty, let code = query.single("code"), isToken(code) else { return nil }
    return .code(code)
  }

  private static func webConfirm(_ parts: URLComponents) -> AuthCallback? {
    guard let query = Parameters(parts.percentEncodedQuery),
      let fragment = Parameters(parts.percentEncodedFragment)
    else { return nil }
    if let failure = AuthCallbackFailure(query) ?? AuthCallbackFailure(fragment) {
      return .failure(failure)
    }
    guard fragment.isEmpty, let hash = query.single("token_hash"), isToken(hash),
      let rawType = query.single("type"), let type = EmailLinkType(rawValue: rawType)
    else { return nil }
    return .tokenHash(hash, type: type)
  }

  /// URL-safe token characters only, 1 to 512 of them.
  static func isToken(_ value: String) -> Bool {
    !value.isEmpty && value.count <= maxTokenLength
      && value.unicodeScalars.allSatisfy { scalar in
        switch scalar {
        case "a"..."z", "A"..."Z", "0"..."9", "-", "_", ".": true
        default: false
        }
      }
  }
}

/// A failed link, without GoTrue's free text (never shown, never logged).
public struct AuthCallbackFailure: Sendable, Equatable {
  /// GoTrue's `error_code` (e.g. `otp_expired`), when it is a plain identifier.
  public var code: String?

  init?(_ parameters: Parameters) {
    guard parameters.contains("error") || parameters.contains("error_code") else { return nil }
    let code = parameters.first("error_code")
    self.code = code.flatMap { value in
      value.count <= 64 && value.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "_") }
        ? value : nil
    }
  }

  public init(code: String?) {
    self.code = code
  }

  /// What the failed link means for the person.
  public var error: AuthError {
    switch code {
    case "over_request_rate_limit": .tooManyRequests(retryAfter: AuthError.requestsRetrySeconds)
    default: .linkExpired
    }
  }
}

/// `a=1&b=2` decoded, remembering repeats so a duplicated parameter can be refused.
struct Parameters {
  private var values: [String: [String]] = [:]

  /// Nil when the string is not valid percent-encoding.
  init?(_ encoded: String?) {
    guard let encoded, !encoded.isEmpty else { return }
    for pair in encoded.split(separator: "&", omittingEmptySubsequences: true) {
      let pieces = pair.split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false)
      guard let name = Self.decode(pieces[0]),
        let value = pieces.count > 1 ? Self.decode(pieces[1]) : ""
      else { return nil }
      values[name, default: []].append(value)
    }
  }

  private static func decode(_ piece: Substring) -> String? {
    String(piece).replacingOccurrences(of: "+", with: " ").removingPercentEncoding
  }

  var isEmpty: Bool { values.isEmpty }

  func contains(_ name: String) -> Bool { values[name] != nil }

  func first(_ name: String) -> String? { values[name]?.first }

  /// The value when the parameter appears exactly once.
  func single(_ name: String) -> String? {
    guard let all = values[name], all.count == 1 else { return nil }
    return all[0]
  }
}
