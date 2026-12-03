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

  /// Handles a URL the app was opened with. Returns false when it is not a sign-in link (the
  /// caller routes it elsewhere); throws when it is one that did not work.
  @discardableResult
  public func handle(_ url: URL) async throws(AuthError) -> Bool {
    guard let callback = AuthCallback(url: url, appCallback: client.config.appCallbackURL,
      webConfirm: client.config.webConfirmURL)
    else { return false }
    try await complete(callback)
    return true
  }

  /// Finishes an email sign-in. Whatever the configured mode, both link shapes work.
  public func complete(_ callback: AuthCallback) async throws(AuthError) {
    switch callback {
    case .failure(let failure):
      throw failure.error
    case .code(let code):
      guard seen.insert("code:\(code)").inserted else { return }
      let verifier: String
      do {
        verifier = try await pending.current().verifier
      } catch {
        seen.remove("code:\(code)")
        throw error
      }
      do {
        let session = try await client.exchangeCode(code, verifier: verifier)
        try await store(session)
        await pending.clear()
      } catch {
        seen.remove("code:\(code)")
        throw error
      }
    case .tokenHash(let hash, let type):
      guard seen.insert("hash:\(hash)").inserted else { return }
      do {
        try await store(try await client.verifyTokenHash(hash, type: type))
      } catch {
        seen.remove("hash:\(hash)")
        throw error
      }
    }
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
