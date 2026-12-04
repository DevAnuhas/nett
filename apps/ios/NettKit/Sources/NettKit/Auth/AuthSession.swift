import Foundation

/// A signed-in session (docs/ios/ARCHITECTURE.md §3.3). Stored as this JSON (camelCase keys) in
/// the Keychain; decoded from GoTrue's session JSON with `init(goTrueJSON:now:)`.
public struct AuthSession: Codable, Sendable, Equatable, CustomStringConvertible,
  CustomDebugStringConvertible
{
  public var accessToken: String
  public var refreshToken: String
  /// Unix seconds.
  public var expiresAt: Int
  public var userId: String
  public var email: String?

  public init(accessToken: String, refreshToken: String, expiresAt: Int, userId: String, email: String?) {
    self.accessToken = accessToken
    self.refreshToken = refreshToken
    self.expiresAt = expiresAt
    self.userId = userId
    self.email = email
  }

  /// Seconds left before the access token expires (negative once it has).
  public func secondsRemaining(at now: Date) -> Int {
    expiresAt - Int(now.timeIntervalSince1970.rounded(.down))
  }

  /// True when fewer than `margin` seconds remain: time to refresh.
  public func needsRefresh(at now: Date, margin: Int) -> Bool {
    secondsRemaining(at: now) < margin
  }

  /// Tokens never reach a log, a crash report or a debugger print.
  public var description: String {
    "AuthSession(userId: \(userId), expiresAt: \(expiresAt), tokens: <redacted>)"
  }
  public var debugDescription: String { description }
}

extension AuthSession {
  /// GoTrue's session JSON (`/token`, `/verify`, `/passkeys/authentication/verify`):
  /// `access_token`, `refresh_token`, `expires_in`, `expires_at`, `user.id`, `user.email`.
  /// `expiresAt` is `expires_at` when present, else `now + expires_in` (as auth-js does).
  public init(goTrueJSON data: Data, now: Date) throws(AuthError) {
    let wire: GoTrueSessionWire
    do {
      wire = try JSONDecoder().decode(GoTrueSessionWire.self, from: data)
    } catch {
      throw .invalidResponse
    }
    guard
      let accessToken = wire.accessToken, !accessToken.isEmpty,
      let refreshToken = wire.refreshToken, !refreshToken.isEmpty,
      let userId = wire.user?.id, !userId.isEmpty
    else { throw .invalidResponse }
    let expiresAt: Int
    if let at = wire.expiresAt {
      expiresAt = at
    } else if let seconds = wire.expiresIn, seconds > 0 {
      expiresAt = Int(now.timeIntervalSince1970.rounded(.down)) + seconds
    } else {
      throw .invalidResponse
    }
    let email = wire.user?.email.flatMap { $0.isEmpty ? nil : $0 }
    self.init(
      accessToken: accessToken, refreshToken: refreshToken, expiresAt: expiresAt, userId: userId,
      email: email)
  }
}

/// GoTrue's wire shape; every field optional so a missing one is a clear `invalidResponse`.
private struct GoTrueSessionWire: Decodable {
  struct User: Decodable {
    let id: String?
    let email: String?
  }

  let accessToken: String?
  let refreshToken: String?
  let expiresIn: Int?
  let expiresAt: Int?
  let user: User?

  enum CodingKeys: String, CodingKey {
    case accessToken = "access_token"
    case refreshToken = "refresh_token"
    case expiresIn = "expires_in"
    case expiresAt = "expires_at"
    case user
  }
}
