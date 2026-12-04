import Foundation

/// Sign-in as the screens use it: send the email (a code, or a PKCE link), check a typed code,
/// finish a link that comes back, finish a passkey ceremony. Composes `GoTrueClient`,
/// `PendingPKCEStore` and `SessionManager`; the passkey sheet itself (ASAuthorizationController)
/// lives in the app.
public actor SignInService {
  private let client: GoTrueClient
  private let sessions: SessionManager
  private let pending: PendingPKCEStore
  private let mode: EmailSignInMode
  /// Callbacks already being handled or handled: opening the same link twice is not an error.
  private var seen: Set<String> = []

  public init(
    client: GoTrueClient, sessions: SessionManager, pending: PendingPKCEStore, mode: EmailSignInMode
  ) {
    self.client = client
    self.sessions = sessions
    self.pending = pending
    self.mode = mode
  }

  // MARK: The email

  /// Sends the sign-in email: in `code` mode the code (with its link), in `pkce` mode the link. A
  /// PKCE resend to the same address within 15 minutes reuses the pending verifier, so the link in
  /// either email works. The address and time are kept for a link that comes back.
  public func sendEmail(to email: String) async throws(AuthError) -> EmailSignInRequest {
    let request: EmailSignInRequest
    switch mode {
    case .code:
      request = try await client.requestEmailCode(email: email)
    case .pkce:
      let reuse = await pending.reusable(for: email)
      request = try await client.requestEmailLink(email: email, pkce: reuse)
    }
    await pending.save(request)
    return request
  }

  /// Checks a typed code for `email` (`code` mode, or a code brought with "I have a code"). The
  /// person typed both, so no pending request is needed; nobody may be signed in, and the session
  /// must be for that address.
  public func verifyCode(_ code: String, email: String) async throws(AuthError) {
    guard await sessions.currentSession == nil else { throw .alreadySignedIn }
    let address = try GoTrueClient.normalizedEmail(email)
    let session = try await client.verifyEmailCode(email: address, code: EmailCode.normalized(code))
    try await keep(session, for: address)
  }

  // MARK: Links

  /// True when `url` is a sign-in link of this build (either shape, an error redirect, or the
  /// sign-in path with another email's type).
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

  /// Finishes an email sign-in link. Any app can open a `nett://` URL and any email can link to the
  /// web's hosts, so a link is completed only when this iPhone asked for it:
  /// - it is a sign-in link (another email's link is refused before anything else),
  /// - nobody is signed in (another account goes through Sign out; a link never switches accounts),
  /// - it has the configured mode's shape (the other shape was never asked for here),
  /// - a sign-in to an address is pending (15 minutes, used once), and
  /// - the session it gives is for that address. Otherwise that session is signed out at once.
  /// The same link opened twice (a tap and its universal-link continuation) completes once, quietly.
  public func complete(_ callback: AuthCallback) async throws(AuthError) {
    let key: String
    switch callback {
    case .failure(let failure): throw failure.error
    case .notSignIn: throw .linkNotForSignIn
    case .webSignIn: throw .linkForWeb
    case .code(let code): key = "code:\(code)"
    case .tokenHash(let hash, _): key = "hash:\(hash)"
    }
    guard seen.insert(key).inserted else { return }
    do {
      try await finish(callback)
    } catch {
      seen.remove(key)
      throw error
    }
  }

  private func finish(_ callback: AuthCallback) async throws(AuthError) {
    guard await sessions.currentSession == nil else { throw .alreadySignedIn }
    let session: AuthSession
    let link: PendingPKCE
    switch (callback, mode) {
    case (.code(let code), .pkce):
      link = try await pending.current()
      guard let verifier = link.verifier else { throw .linkFromAnotherDevice }
      session = try await client.exchangeCode(code, verifier: verifier)
    case (.tokenHash(let hash, let type), .code):
      link = try await pending.current()
      session = try await client.verifyTokenHash(hash, type: type)
    default:
      throw .linkFromAnotherDevice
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
