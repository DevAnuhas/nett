import Foundation

/// Sign-in as the screens use it: send an email link, finish one that comes back, finish a
/// passkey ceremony. Composes `GoTrueClient`, `PendingPKCEStore` and `SessionManager`; the
/// passkey sheet itself (ASAuthorizationController) lives in the app.
public actor SignInService {
  private let client: GoTrueClient
  private let sessions: SessionManager
  private let pending: PendingPKCEStore
  private let mode: EmailLinkMode
  /// Callbacks already being handled or handled: opening the same link twice is not an error.
  private var seen: Set<String> = []

  public init(
    client: GoTrueClient, sessions: SessionManager, pending: PendingPKCEStore, mode: EmailLinkMode
  ) {
    self.client = client
    self.sessions = sessions
    self.pending = pending
    self.mode = mode
  }

  // MARK: Email link

  /// Sends a sign-in link. In PKCE mode a resend to the same address within 15 minutes reuses the
  /// pending verifier, so the link in either email works.
  public func sendEmailLink(to email: String) async throws(AuthError) -> EmailLinkRequest {
    let reuse = mode == .pkce ? await pending.reusable(for: email) : nil
    let request = try await client.requestEmailLink(email: email, mode: mode, pkce: reuse)
    await pending.save(request)
    return request
  }

  /// True when `url` is a sign-in link of this build (either shape, or an error redirect).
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
    AuthCallback(url: url, appCallback: client.config.appCallbackURL, webConfirm: client.config.webConfirmURL)
  }

  /// Finishes an email sign-in. Any app can open a `nett://` URL or a universal link, so a link is
  /// completed only when this iPhone asked for it:
  /// - nobody is signed in (another account goes through Sign out; a link never switches accounts),
  /// - it has the configured mode's shape (the other shape was never asked for here),
  /// - a link to an address is pending (15 minutes, used once), and
  /// - the session it gives is for that address. Otherwise that session is signed out at once.
  /// The same link opened twice (a tap and its universal-link continuation) completes once, quietly.
  public func complete(_ callback: AuthCallback) async throws(AuthError) {
    let key: String
    switch callback {
    case .failure(let failure): throw failure.error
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
    case (.tokenHash(let hash, let type), .tokenHash):
      link = try await pending.current()
      session = try await client.verifyTokenHash(hash, type: type)
    default:
      throw .linkFromAnotherDevice
    }
    guard let email = session.email, PendingPKCEStore.sameAddress(email, link.email) else {
      // Someone else's link: their session must not stay alive on this iPhone, even unstored.
      try? await client.signOut(accessToken: session.accessToken)
      throw .linkFromAnotherDevice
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
