import Foundation

/// Sign-in as the screens use it: send the email, check a typed code, finish a link that comes
/// back, finish a passkey ceremony. Composes `GoTrueClient`, `PendingPKCEStore` and
/// `SessionManager`; the passkey sheet itself (ASAuthorizationController) lives in the app.
///
/// There is no mode (docs/ios/ARCHITECTURE.md §3.2): every build sends the one PKCE request and
/// accepts what either email brings back, so it works before and after the Resend cutover with
/// no rebuild. Today's email has only Supabase's link (back as `nett://auth/callback?code=…`);
/// the branded one adds the 6-digit code and the `/auth/confirm` universal link.
public actor SignInService {
  private let client: GoTrueClient
  private let sessions: SessionManager
  private let pending: PendingPKCEStore
  /// Callbacks already being handled or handled: opening the same link twice is not an error.
  private var seen: Set<String> = []

  public init(client: GoTrueClient, sessions: SessionManager, pending: PendingPKCEStore) {
    self.client = client
    self.sessions = sessions
    self.pending = pending
  }

  // MARK: The email

  /// Sends the sign-in email. A resend to the same address within 15 minutes reuses the pending
  /// verifier, so the link in either email works. The address, time and verifier are kept for a
  /// link that comes back.
  public func sendEmail(to email: String) async throws(AuthError) -> EmailSignInRequest {
    let reuse = await pending.reusable(for: email)
    let request = try await client.requestSignInEmail(email: email, pkce: reuse)
    await pending.save(request)
    return request
  }

  /// The sign-in email this iPhone sent and still waits on (15 minutes), without its verifier: what
  /// "Check your email" shows again when Nett was closed meanwhile.
  public func sentEmail() async -> SentEmail? {
    guard let waiting = await pending.active() else { return nil }
    return SentEmail(email: waiting.email, sentAt: waiting.createdAt)
  }

  /// Checks a typed code for `email`, the address on the "Check your email" step. The person typed
  /// both, so no pending request is needed; nobody may be signed in, and the session must be for
  /// that address.
  public func verifyCode(_ code: String, email: String) async throws(AuthError) {
    guard await sessions.currentSession == nil else { throw .alreadySignedIn }
    let address = try GoTrueClient.normalizedEmail(email)
    let session = try await client.verifyEmailCode(email: address, code: EmailCode.normalized(code))
    try await keep(session, for: address)
  }

  // MARK: Links

  /// True when `url` is a sign-in link (either shape, an error redirect, or the sign-in path with
  /// another email's type or without `via=app`): it is answered in words, not routed elsewhere.
  public nonisolated func isSignInLink(_ url: URL) -> Bool {
    callback(for: url) != nil
  }

  /// Handles a URL the app was opened with. Returns false when it is not a sign-in link (the
  /// caller routes it elsewhere); throws when it is one that did not work.
  @discardableResult
  public func handle(_ url: URL) async throws(AuthError) -> Bool {
    guard let callback = callback(for: url) else { return false }
    try await complete(callback)
    return true
  }

  private nonisolated func callback(for url: URL) -> AuthCallback? {
    AuthCallback(url: url, appCallback: client.config.appCallbackURL, signInLink: client.config.signInLink)
  }

  /// Finishes an email sign-in link, either shape. Any app can open a `nett://` URL and any email can
  /// link to the web's hosts, so a link is completed only when this iPhone asked for it:
  /// - it is a sign-in link asked for in the app (another email's link, or one without `via=app`,
  ///   is refused before anything else),
  /// - nobody is signed in (another account goes through Sign out; a link never switches accounts),
  /// - a sign-in to an address is pending (15 minutes, used once), with its verifier for a code,
  /// - the session it gives is for that address. Otherwise that session is signed out at once.
  /// The same link opened twice (a tap and its universal-link continuation) completes once, quietly.
  public func complete(_ callback: AuthCallback) async throws(AuthError) {
    let credential: LinkCredential
    switch callback {
    case .failure(let failure): throw failure.error
    case .notSignIn: throw .linkNotForSignIn
    case .webSignIn: throw .linkForWeb
    case .code(let code): credential = .code(code)
    case .tokenHash(let hash, let type): credential = .tokenHash(hash, type: type)
    }
    guard seen.insert(credential.key).inserted else { return }
    do {
      try await finish(credential)
    } catch {
      seen.remove(credential.key)
      throw error
    }
  }

  /// What a sign-in link carries, once it passed every check that needs no lookup.
  private enum LinkCredential {
    /// `nett://auth/callback?code=…`: exchanged with the pending verifier.
    case code(String)
    /// `/auth/confirm?token_hash=…`: verified as the link carries it (GoTrue's hash of a PKCE
    /// request starts with `pkce_`; the app never builds or changes it).
    case tokenHash(String, type: EmailLinkType)

    var key: String {
      switch self {
      case .code(let code): "code:\(code)"
      case .tokenHash(let hash, _): "hash:\(hash)"
      }
    }
  }

  private func finish(_ credential: LinkCredential) async throws(AuthError) {
    guard await sessions.currentSession == nil else { throw .alreadySignedIn }
    let link = try await pending.current()
    let session: AuthSession
    switch credential {
    case .code(let code):
      guard let verifier = link.verifier else { throw .linkFromAnotherDevice }
      session = try await client.exchangeCode(code, verifier: verifier)
    case .tokenHash(let hash, let type):
      session = try await client.verifyTokenHash(hash, type: type)
    }
    try await keep(session, for: link.email, mismatch: .linkFromAnotherDevice)
  }

  /// Stores a session from an email sign-in, after checking it is for `address`. Someone else's
  /// session must not stay alive on this iPhone, even unstored: it is signed out at once.
  private func keep(
    _ session: AuthSession, for address: String, mismatch: AuthError = .invalidResponse
  ) async throws(AuthError) {
    guard let email = session.email, PendingPKCEStore.sameAddress(email, address) else {
      try? await client.signOut(accessToken: session.accessToken)
      throw mismatch
    }
    try await store(session)
    await pending.clear()
  }

  // MARK: Passkeys

  /// Step 1 of a passkey sign-in: the challenge for the passkey sheet.
  public func passkeyOptions() async throws(AuthError) -> PasskeyChallenge<PasskeyRequestOptions> {
    try await client.authenticationOptions()
  }

  /// Step 3: the sheet's assertion, verified by GoTrue, becomes the session.
  public func completePasskey(challengeId: String, assertion: PasskeyAssertion) async throws(AuthError) {
    let session = try await client.verifyAuthentication(challengeId: challengeId, credential: assertion)
    try await store(session)
  }

  private func store(_ session: AuthSession) async throws(AuthError) {
    do {
      try await sessions.signIn(session)
    } catch {
      throw .storageFailed
    }
  }
}

/// A sign-in email this iPhone sent: the address and when (never the verifier).
public struct SentEmail: Sendable, Equatable {
  public var email: String
  public var sentAt: Date

  public init(email: String, sentAt: Date) {
    self.email = email
    self.sentAt = sentAt
  }
}
