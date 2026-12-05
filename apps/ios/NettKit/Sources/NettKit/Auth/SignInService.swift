import Foundation

/// Sign-in as the screens use it: send the email, check a typed code, finish a link that comes
/// back, finish a passkey ceremony, explore the demo. Composes `GoTrueClient`, `PendingPKCEStore`,
/// `SessionManager` and the demo's token minting (`DemoSessionMinting`, the app API); the passkey
/// sheet itself (ASAuthorizationController) lives in the app.
///
/// There is no mode (docs/ios/ARCHITECTURE.md §3.2): every build sends the one PKCE request and
/// accepts what either email brings back, so it works before and after the Resend cutover with
/// no rebuild. Today's email has only Supabase's link (back as `nett://auth/callback?code=…`);
/// the branded one adds the 6-digit code and the `/auth/confirm` universal link.
public actor SignInService {
  private let client: GoTrueClient
  private let sessions: SessionManager
  private let pending: PendingPKCEStore
  /// The demo's one-time tokens (the app API); nil in a build that has none to ask.
  private let demo: (any DemoSessionMinting)?
  /// Links that signed someone in, and whom (the user id). The same link opened again is quietly
  /// done only while that person is still signed in; once nobody is, it was used and says so, never
  /// a quiet success with nobody signed in.
  private var completed: [String: String] = [:]
  /// Links being finished right now. The same link opened again meanwhile (a tap and its
  /// universal-link continuation) waits for that attempt and gets its outcome: never a second
  /// request, and never "signed in" before the first attempt has signed anyone in.
  private var attempts: [String: Task<Result<String, AuthError>, Never>] = [:]
  /// How many callers wait on an attempt right now (tests set up the race with it).
  private(set) var linkWaiters = 0

  public init(
    client: GoTrueClient, sessions: SessionManager, pending: PendingPKCEStore, demo: (any DemoSessionMinting)? = nil
  ) {
    self.client = client
    self.sessions = sessions
    self.pending = pending
    self.demo = demo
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
    _ = try await keep(session, for: address)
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
  /// The same link opened twice (a tap and its universal-link continuation) completes once: a second
  /// open while the first is finishing waits for it and shares its outcome; one after it worked is
  /// quietly done while that person is still signed in, and refused as used once nobody is; one
  /// after it failed tries again (offline, say).
  public func complete(_ callback: AuthCallback) async throws(AuthError) {
    let credential: LinkCredential
    switch callback {
    case .failure(let failure): throw failure.error
    case .notSignIn: throw .linkNotForSignIn
    case .webSignIn: throw .linkForWeb
    case .code(let code): credential = .code(code)
    case .tokenHash(let hash, let type): credential = .tokenHash(hash, type: type)
    }
    let key = credential.key
    if let signedIn = completed[key] { return try await alreadyUsed(by: signedIn) }
    let attempt = attempts[key] ?? start(credential)
    linkWaiters += 1
    let result = await attempt.value
    linkWaiters -= 1
    if case .failure(let error) = result { throw error }
  }

  /// A link that already signed `userId` in, opened again: quietly done while that person is signed
  /// in (the duplicate of a tap); used, once nobody is; never a switch to someone else's account.
  private func alreadyUsed(by userId: String) async throws(AuthError) {
    let current = await sessions.currentSession?.userId
    if current == userId { return }
    throw current == nil ? AuthError.linkExpired : AuthError.alreadySignedIn
  }

  /// Starts finishing a link, once per link at a time. Its result is the user it signed in.
  private func start(_ credential: LinkCredential) -> Task<Result<String, AuthError>, Never> {
    let key = credential.key
    let task = Task<Result<String, AuthError>, Never> {
      let result: Result<String, AuthError>
      do throws(AuthError) {
        result = .success(try await self.finish(credential))
      } catch {
        result = .failure(error)
      }
      self.settle(key, result)
      return result
    }
    attempts[key] = task
    return task
  }

  /// An attempt has ended: a link that signed someone in stays done for them; one that failed may
  /// be tried again.
  private func settle(_ key: String, _ result: Result<String, AuthError>) {
    attempts[key] = nil
    if case .success(let userId) = result { completed[key] = userId }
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

  /// Finishes a link: the user it signed in.
  private func finish(_ credential: LinkCredential) async throws(AuthError) -> String {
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
    return try await keep(session, for: link.email, mismatch: .linkFromAnotherDevice)
  }

  /// Stores a session from an email sign-in, after checking it is for `address`; the user it signed
  /// in. Someone else's session must not stay alive on this iPhone, even unstored: it is signed out
  /// at once.
  private func keep(
    _ session: AuthSession, for address: String, mismatch: AuthError = .invalidResponse
  ) async throws(AuthError) -> String {
    guard let email = session.email, PendingPKCEStore.sameAddress(email, address) else {
      await revoke(session)
      throw mismatch
    }
    try await store(session)
    return session.userId
  }

  // MARK: The demo

  /// "Explore the demo" (D8): the shared demo workspace, as the web's. The app API mints the demo's
  /// one-time token (only ever for the demo account) and Auth verifies it here, as a sign-in link's
  /// token, so no password and no session pass through the API. Nobody may be signed in. Auth
  /// keeps one magic-link token per account and every mint replaces it, so a token Auth refuses as
  /// used was replaced by another visitor's mint: it is asked for once more, as the web's
  /// signInDemoAction tries twice. Any refusal of the app API's is `demoUnavailable`.
  public func signInDemo() async throws(AuthError) {
    guard let demo else { throw .demoUnavailable }
    guard await sessions.currentSession == nil else { throw .alreadySignedIn }
    do {
      try await keepDemo(try await Self.demoToken(from: demo))
    } catch .linkExpired {
      do {
        try await keepDemo(try await Self.demoToken(from: demo))
      } catch .linkExpired {
        throw .demoUnavailable
      }
    }
  }

  /// Verifies the demo's token with Auth (a magic link to the demo account) and keeps the session
  /// like any sign-in's. A token Auth refuses is `linkExpired`, as a used sign-in link is.
  private func keepDemo(_ token: DemoSession) async throws(AuthError) {
    try await store(try await client.verifyTokenHash(token.tokenHash, type: .magiclink))
  }

  /// The demo's token from the app API; its failures as sign-in says them.
  private static func demoToken(from demo: any DemoSessionMinting) async throws(AuthError) -> DemoSession {
    do {
      return try await demo.demoSession()
    } catch APIError.offline {
      throw .offline
    } catch is CancellationError {
      throw .cancelled
    } catch {
      throw .demoUnavailable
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

  /// Every sign-in route ends here: the link, the typed code and the passkey.
  /// - The session is stored only if nobody is signed in, in one step: two routes finishing at once
  ///   (a link and a typed code) never overwrite each other. The second session is signed out at
  ///   GoTrue rather than left alive unstored; for the same person it is no error.
  /// - A session the Keychain refuses is signed out too.
  /// - Any sign-in ends the email sign-in still pending, so "Check your email" and its link go with
  ///   it (a passkey sign-in used to leave them behind).
  private func store(_ session: AuthSession) async throws(AuthError) {
    let existing: AuthSession?
    do {
      existing = try await sessions.signInIfSignedOut(session)
    } catch {
      await revoke(session)
      throw .storageFailed
    }
    if let existing {
      await revoke(session)
      guard existing.userId == session.userId else { throw .alreadySignedIn }
    }
    await pending.clear()
  }

  /// Ends a session this iPhone will not keep (`/logout`, scope local, with its own bearer); best
  /// effort, offline included.
  private func revoke(_ session: AuthSession) async {
    try? await client.signOut(accessToken: session.accessToken)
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
