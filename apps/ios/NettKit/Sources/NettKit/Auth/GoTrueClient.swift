import Foundation

/// Where GoTrue lives and where its email links send people back to.
public struct GoTrueConfig: Sendable, Equatable {
  public var supabaseURL: URL
  /// The publishable key: public by design (it is in the web bundle), sent as `apikey`.
  public var publishableKey: String
  /// PKCE email links land here (`nett://auth/callback?code=…`); must be in GoTrue's Redirect URLs.
  public var appCallbackURL: URL
  /// Token-hash email links land here as a universal link.
  public var webConfirmURL: URL

  public init(
    supabaseURL: URL,
    publishableKey: String,
    appCallbackURL: URL = AuthCallback.appCallbackURL,
    webConfirmURL: URL = AuthCallback.webConfirmURL
  ) {
    self.supabaseURL = supabaseURL
    self.publishableKey = publishableKey
    self.appCallbackURL = appCallbackURL
    self.webConfirmURL = webConfirmURL
  }

  /// `<SUPABASE>/auth/v1`.
  public var authURL: URL { HTTPRequestBuilder.url(supabaseURL, path: "/auth/v1") }
}

/// How the email link reaches the app (`NettEmailLinkMode`, docs/ios/ARCHITECTURE.md §3.2).
public enum EmailLinkMode: String, Sendable, Equatable, CaseIterable {
  /// The link verifies in Safari, which hands `nett://auth/callback?code=…` to the app.
  case pkce
  /// The email template links to the universal link with the token hash (needs custom SMTP).
  case tokenHash = "token_hash"
}

/// The `type` of a token-hash link: what GoTrue's `/verify` takes for an email sign-in.
public enum EmailLinkType: String, Sendable, Equatable, CaseIterable {
  case magiclink
  /// A first sign-in creates the user; GoTrue sends the "confirm sign-up" email.
  case signup
  case email
}

/// A sent email link: the address it went to and, in PKCE mode, the pair whose verifier must be
/// kept until the link comes back.
public struct EmailLinkRequest: Sendable, Equatable {
  public var email: String
  public var mode: EmailLinkMode
  public var pkce: PKCE?
}

/// A hand-written GoTrue client (I-001): exactly the calls nett needs, shaped as auth-js 2.120
/// shapes them (dist/main/GoTrueClient.js, lib/fetch.js):
///
/// - headers: `apikey`, `Content-Type: application/json;charset=UTF-8`, `Accept`, and
///   `X-Supabase-Api-Version: 2024-01-01` (so error bodies carry a string `code`);
///   `Authorization: Bearer <access token>` on signed-in calls only.
/// - `redirect_to` is a query parameter, form-encoded like `URLSearchParams`.
/// - PKCE: `code_challenge` + `code_challenge_method: "s256"` in the `/otp` body.
///
/// Stateless: the pending PKCE verifier and the session live in `PendingPKCEStore` and
/// `SessionManager`.
public struct GoTrueClient: Sendable {
  public static let apiVersion = "2024-01-01"

  public let config: GoTrueConfig
  private let transport: any HTTPTransport
  private let now: @Sendable () -> Date

  public init(
    config: GoTrueConfig, transport: any HTTPTransport, now: @escaping @Sendable () -> Date = { Date() }
  ) {
    self.config = config
    self.transport = transport
    self.now = now
  }

  // MARK: Email link

  /// `POST /otp?redirect_to=…`. In PKCE mode the body carries the challenge of `pkce` (a fresh
  /// pair when nil; pass the pending one to resend so either email's link works).
  public func requestEmailLink(
    email: String, mode: EmailLinkMode, pkce: PKCE? = nil
  ) async throws(AuthError) -> EmailLinkRequest {
    let address = try Self.normalizedEmail(email)
    let redirect: URL
    let pair: PKCE?
    switch mode {
    case .pkce:
      redirect = config.appCallbackURL
      do {
        pair = try pkce ?? PKCE.generate()
      } catch {
        throw .server(status: 0, code: "random_unavailable")
      }
    case .tokenHash:
      redirect = config.webConfirmURL
      pair = nil
    }
    let body = OTPBody(
      email: address, createUser: true, codeChallenge: pair?.challenge,
      codeChallengeMethod: pair == nil ? nil : PKCE.method)
    _ = try await perform(
      "POST", "/otp", query: [("redirect_to", redirect.absoluteString)], body: body,
      operation: .sendEmailLink)
    return EmailLinkRequest(email: address, mode: mode, pkce: pair)
  }

  /// `POST /token?grant_type=pkce` `{ auth_code, code_verifier }` → session.
  public func exchangeCode(_ code: String, verifier: String) async throws(AuthError) -> AuthSession {
    let data = try await perform(
      "POST", "/token", query: [("grant_type", "pkce")],
      body: ["auth_code": code, "code_verifier": verifier], operation: .completeEmailLink)
    return try AuthSession(goTrueJSON: data, now: now())
  }

  /// `POST /verify` `{ type, token_hash }` → session.
  public func verifyTokenHash(_ tokenHash: String, type: EmailLinkType) async throws(AuthError)
    -> AuthSession
  {
    let data = try await perform(
      "POST", "/verify", body: ["type": type.rawValue, "token_hash": tokenHash],
      operation: .completeEmailLink)
    return try AuthSession(goTrueJSON: data, now: now())
  }

  // MARK: Session

  /// `POST /token?grant_type=refresh_token` `{ refresh_token }` → a new session (rotated token).
  public func refresh(_ refreshToken: String) async throws(AuthError) -> AuthSession {
    let data = try await perform(
      "POST", "/token", query: [("grant_type", "refresh_token")],
      body: ["refresh_token": refreshToken], operation: .refresh)
    return try AuthSession(goTrueJSON: data, now: now())
  }

  /// `POST /logout?scope=local` (Bearer): revokes this phone's refresh token. A session the server
  /// no longer knows (401, 403, 404) counts as signed out, as in auth-js.
  public func signOut(accessToken: String) async throws(AuthError) {
    do {
      _ = try await perform(
        "POST", "/logout", query: [("scope", "local")], body: Optional<[String: String]>.none,
        bearer: accessToken, operation: .account)
    } catch .unauthorized {
      return
    } catch .server(let status, _) where status == 403 || status == 404 {
      return
    }
  }

  // MARK: Passkeys

  /// `POST /passkeys/authentication/options` `{}`.
  public func authenticationOptions() async throws(AuthError) -> PasskeyChallenge<PasskeyRequestOptions> {
    let data = try await perform(
      "POST", "/passkeys/authentication/options", body: [String: String](),
      operation: .passkeySignIn)
    return try PasskeyChallenge(authenticationJSON: data)
  }

  /// `POST /passkeys/authentication/verify` `{ challenge_id, credential }` → session.
  public func verifyAuthentication(
    challengeId: String, credential: PasskeyAssertion
  ) async throws(AuthError) -> AuthSession {
    let data = try await perform(
      "POST", "/passkeys/authentication/verify",
      body: VerifyBody(challengeId: challengeId, credential: credential),
      operation: .passkeySignIn)
    return try AuthSession(goTrueJSON: data, now: now())
  }

  /// `POST /passkeys/registration/options` `{}` (Bearer).
  public func registrationOptions(accessToken: String) async throws(AuthError)
    -> PasskeyChallenge<PasskeyCreationOptions>
  {
    let data = try await perform(
      "POST", "/passkeys/registration/options", body: [String: String](), bearer: accessToken,
      operation: .passkeyRegistration)
    return try PasskeyChallenge(registrationJSON: data)
  }

  /// `POST /passkeys/registration/verify` `{ challenge_id, credential }` (Bearer) → the new passkey.
  public func verifyRegistration(
    challengeId: String, credential: PasskeyRegistration, accessToken: String
  ) async throws(AuthError) -> PasskeyInfo {
    let data = try await perform(
      "POST", "/passkeys/registration/verify",
      body: VerifyBody(challengeId: challengeId, credential: credential), bearer: accessToken,
      operation: .passkeyRegistration)
    return try Self.decode(PasskeyInfo.self, from: data)
  }

  /// `GET /passkeys` (Bearer).
  public func listPasskeys(accessToken: String) async throws(AuthError) -> [PasskeyInfo] {
    let data = try await perform(
      "GET", "/passkeys", body: Optional<[String: String]>.none, bearer: accessToken,
      operation: .account)
    return try Self.decode([PasskeyInfo].self, from: data)
  }

  /// The longest passkey name GoTrue keeps, in Unicode code points (GoTrue counts runes, not characters).
  public static let maxPasskeyName = 120

  /// `PATCH /passkeys/:id { friendly_name }` (Bearer). The name is trimmed; 1 to 120 code points.
  public func renamePasskey(
    id: String, friendlyName: String, accessToken: String
  ) async throws(AuthError) -> PasskeyInfo {
    let name = friendlyName.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !name.isEmpty, name.unicodeScalars.count <= Self.maxPasskeyName else { throw .invalidName }
    let data = try await perform(
      "PATCH", "/passkeys/\(try Self.passkeyPath(id))", body: ["friendly_name": name],
      bearer: accessToken, operation: .account)
    return try Self.decode(PasskeyInfo.self, from: data)
  }

  /// `DELETE /passkeys/:id` (Bearer).
  public func deletePasskey(id: String, accessToken: String) async throws(AuthError) {
    _ = try await perform(
      "DELETE", "/passkeys/\(try Self.passkeyPath(id))", body: Optional<[String: String]>.none,
      bearer: accessToken, operation: .account)
  }

  // MARK: Plumbing

  /// Trimmed; refused unless it looks like `name@domain.tld` (GoTrue validates for real).
  static func normalizedEmail(_ email: String) throws(AuthError) -> String {
    let address = email.trimmingCharacters(in: .whitespacesAndNewlines)
    guard address.count <= 254, address.wholeMatch(of: /[^\s@]+@[^\s@]+\.[^\s@]+/) != nil else {
      throw .invalidEmail
    }
    return address
  }

  /// Passkey ids are UUIDs; anything else never reaches a URL path (no `../`, no query).
  static func passkeyPath(_ id: String) throws(AuthError) -> String {
    guard let uuid = UUID(uuidString: id) else { throw .invalidResponse }
    return uuid.uuidString.lowercased()
  }

  static func decode<T: Decodable>(_ type: T.Type, from data: Data) throws(AuthError) -> T {
    do {
      return try JSONDecoder().decode(type, from: data)
    } catch {
      throw .invalidResponse
    }
  }

  /// The request as it goes out (exposed for tests).
  func request(
    _ method: String, _ path: String, query: [(String, String)], body: Data?, bearer: String?
  ) -> URLRequest {
    var request = URLRequest(url: HTTPRequestBuilder.url(config.authURL, path: path, query: query))
    request.httpMethod = method
    request.setValue(config.publishableKey, forHTTPHeaderField: "apikey")
    request.setValue("application/json;charset=UTF-8", forHTTPHeaderField: "Content-Type")
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    request.setValue(Self.apiVersion, forHTTPHeaderField: "X-Supabase-Api-Version")
    if let bearer { request.setValue("Bearer \(bearer)", forHTTPHeaderField: "Authorization") }
    request.httpBody = body
    return request
  }

  private func perform<Body: Encodable>(
    _ method: String, _ path: String, query: [(String, String)] = [], body: Body?,
    bearer: String? = nil, operation: AuthOperation
  ) async throws(AuthError) -> Data {
    let encoded: Data?
    do {
      encoded = try body.map { try HTTPRequestBuilder.jsonEncoder().encode($0) }
    } catch {
      throw .invalidResponse
    }
    let data: Data
    let response: HTTPURLResponse
    do {
      (data, response) = try await transport.send(
        request(method, path, query: query, body: encoded, bearer: bearer))
    } catch {
      throw AuthError(TransportError.from(error))
    }
    guard (200..<300).contains(response.statusCode) else {
      let failure = GoTrueFailure(
        status: response.statusCode, body: data,
        retryAfter: HTTPRequestBuilder.retryAfter(response))
      throw AuthError(failure, during: operation)
    }
    return data
  }
}

private struct OTPBody: Encodable {
  let email: String
  let createUser: Bool
  let codeChallenge: String?
  let codeChallengeMethod: String?

  enum CodingKeys: String, CodingKey {
    case email
    case createUser = "create_user"
    case codeChallenge = "code_challenge"
    case codeChallengeMethod = "code_challenge_method"
  }
}

private struct VerifyBody<Credential: Encodable>: Encodable {
  let challengeId: String
  let credential: Credential

  enum CodingKeys: String, CodingKey {
    case challengeId = "challenge_id"
    case credential
  }
}
