import Foundation

/// Where GoTrue lives and where its emails send people back to.
public struct GoTrueConfig: Sendable, Equatable {
  public var supabaseURL: URL
  /// The publishable key: public by design (it is in the web bundle), sent as `apikey`.
  public var publishableKey: String
  /// PKCE email links land here (`nett://auth/callback?code=…`); must be in GoTrue's Redirect URLs.
  public var appCallbackURL: URL
  /// The email's sign-in link, opened as a universal link (once the branded templates send it).
  public var signInLink: SignInLink
  /// The relying parties a passkey may be for (lower-cased hosts): the app's `webcredentials`
  /// domains. Options naming any other are refused before the passkey sheet (review-30 L3).
  public var passkeyRelyingParties: Set<String>

  public init(
    supabaseURL: URL,
    publishableKey: String,
    appCallbackURL: URL = AuthCallback.appCallbackURL,
    signInLink: SignInLink,
    passkeyRelyingParties: Set<String>
  ) {
    self.supabaseURL = supabaseURL
    self.publishableKey = publishableKey
    self.appCallbackURL = appCallbackURL
    self.signInLink = signInLink
    self.passkeyRelyingParties = Set(passkeyRelyingParties.map { $0.lowercased() })
  }

  /// `<SUPABASE>/auth/v1`.
  public var authURL: URL { HTTPRequestBuilder.url(supabaseURL, path: "/auth/v1") }
}

/// The `type` of an email sign-in, as GoTrue's `/verify` takes it. Only these sign someone in from
/// an email they asked for; `recovery`, `invite` and `email_change` links are never verified here.
public enum EmailLinkType: String, Sendable, Equatable, CaseIterable {
  /// A code or link from `/otp`, for a first sign-in (sign-up) too.
  case email
  case magiclink
  case signup
}

/// The email's sign-in link: `https://<host><path>?token_hash=…&type=<type>&via=<via>`, accepted
/// on every host in `hosts` (nettledger.com and nett-ledger.vercel.app through the move), only for
/// `type`, and only with `via`: the branded template adds `via=app` only when the email was asked
/// for with `redirect_to=nett://auth/callback`, so a link without it was asked for on the web. From
/// Info.plist (`NettSignInLinkHosts`, `NettSignInLinkPath`, `NettSignInLinkType`,
/// `NettSignInLinkVia`), which `Config/Identity.xcconfig` fills; nothing about it is fixed in code.
public struct SignInLink: Sendable, Equatable {
  /// Lower-cased host names, no scheme, port or path.
  public let hosts: [String]
  /// Starts with `/`; compared exactly.
  public let path: String
  public let type: EmailLinkType
  /// The `via` value that marks a link as asked for in the app (`app`).
  public let via: String

  /// Nil unless every host is a plain host name, the path a plain absolute path and `via` a plain
  /// lower-case word.
  public init?(hosts: [String], path: String, type: EmailLinkType, via: String) {
    let names = hosts.map { $0.lowercased() }
    guard !names.isEmpty, names.allSatisfy(HostName.isValid), Self.isPath(path),
      AuthCallback.isWord(via)
    else { return nil }
    self.hosts = names
    self.path = path
    self.type = type
    self.via = via
  }

  /// `/` then segments of URL-safe characters; no query, fragment, `.` or `..` segment.
  static func isPath(_ path: String) -> Bool {
    guard path.hasPrefix("/"), path.count > 1, path.count <= 256 else { return false }
    return path.dropFirst().split(separator: "/", omittingEmptySubsequences: false).allSatisfy { segment in
      !segment.isEmpty && segment != "." && segment != ".."
        && segment.unicodeScalars.allSatisfy { scalar in
          switch scalar {
          case "a"..."z", "A"..."Z", "0"..."9", "-", "_", ".": true
          default: false
          }
        }
    }
  }
}

/// A sent sign-in email: the address it went to and the PKCE pair whose verifier must be kept until
/// the link comes back.
public struct EmailSignInRequest: Sendable, Equatable {
  public var email: String
  public var pkce: PKCE

  public init(email: String, pkce: PKCE) {
    self.email = email
    self.pkce = pkce
  }
}

/// A hand-written GoTrue client (I-001): exactly the calls Nett needs, shaped as auth-js 2.120
/// shapes them (dist/main/GoTrueClient.js, lib/fetch.js):
///
/// - headers: `apikey`, `Content-Type: application/json;charset=UTF-8`, `Accept`, and
///   `X-Supabase-Api-Version: 2024-01-01` (so error bodies carry a string `code`);
///   `Authorization: Bearer <access token>` on signed-in calls only.
/// - `redirect_to` is a query parameter, form-encoded like `URLSearchParams`.
/// - PKCE: `code_challenge` + `code_challenge_method: "s256"` in the `/otp` body.
/// - Email codes: `verifyOtp({ email, token, type: "email" })` is `POST /verify` with those three;
///   a link's token hash: `verifyOtp({ token_hash, type: "email" })`.
///
/// Stateless: the pending sign-in (address, time, PKCE verifier) and the session live in
/// `PendingPKCEStore` and `SessionManager`.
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

  // MARK: Email sign-in

  /// The one way the app asks for a sign-in email, before and after the Resend cutover alike:
  /// `POST /otp?redirect_to=nett://auth/callback` `{ email, create_user: true, code_challenge,
  /// code_challenge_method: "s256" }` with the S256 challenge of `pkce` (a fresh pair when nil;
  /// pass the pending one to resend so either email's link works). Today's email carries
  /// Supabase's link, which comes back as `nett://auth/callback?code=…`; the branded one also
  /// carries the 6-digit code and `https://<host>/auth/confirm?token_hash=…&type=email&via=app`,
  /// which it marks `via=app` because of this exact `redirect_to`.
  public func requestSignInEmail(email: String, pkce: PKCE? = nil) async throws(AuthError) -> EmailSignInRequest {
    let address = try Self.normalizedEmail(email)
    let pair: PKCE
    do {
      pair = try pkce ?? PKCE.generate()
    } catch {
      throw .server(status: 0, code: "random_unavailable")
    }
    let body = OTPBody(
      email: address, createUser: true, codeChallenge: pair.challenge, codeChallengeMethod: PKCE.method)
    _ = try await perform(
      "POST", "/otp", query: [("redirect_to", config.appCallbackURL.absoluteString)], body: body,
      operation: .sendEmail)
    return EmailSignInRequest(email: address, pkce: pair)
  }

  /// `POST /verify` `{ type: "email", email, token }` → session. The code must be six ASCII digits
  /// (`EmailCode.normalized`); anything else never leaves the phone.
  public func verifyEmailCode(email: String, code: String) async throws(AuthError) -> AuthSession {
    let address = try Self.normalizedEmail(email)
    guard EmailCode.isComplete(code) else { throw .incompleteCode }
    let data = try await perform(
      "POST", "/verify", body: ["type": EmailLinkType.email.rawValue, "email": address, "token": code],
      operation: .verifyCode)
    return try AuthSession(goTrueJSON: data, now: now())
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
    let challenge = try PasskeyChallenge(authenticationJSON: data)
    try allowRelyingParty(challenge.options.rpId)
    return challenge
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
    let challenge = try PasskeyChallenge(registrationJSON: data)
    try allowRelyingParty(challenge.options.rp.id)
    return challenge
  }

  /// GoTrue names the relying party; it must be one of the app's `webcredentials` domains. A
  /// missing one, or any other host, is refused as a response the app cannot use.
  private func allowRelyingParty(_ id: String?) throws(AuthError) {
    guard let id = id?.lowercased(), config.passkeyRelyingParties.contains(id) else { throw .invalidResponse }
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
  let codeChallenge: String
  let codeChallengeMethod: String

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
