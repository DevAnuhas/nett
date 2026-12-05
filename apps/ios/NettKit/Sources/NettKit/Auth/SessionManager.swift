import Foundation

/// Holds the session and hands out valid access tokens (docs/ios/ARCHITECTURE.md §3.3):
///
/// - refreshes when fewer than `refreshMargin` (60) seconds remain, one refresh at a time: every
///   caller that needs a token while a refresh is in flight waits for that same refresh;
/// - signs out locally (clears the store, emits `.signedOut`) when GoTrue rejects the refresh
///   token (400/401), unless another process (the share extension) already stored a newer one;
/// - keeps the session on network errors, 5xx and rate limits; while the old access token has not
///   expired yet it is still handed out;
/// - a sign-in or sign-out while a refresh is in flight wins: that refresh's result is dropped.
public actor SessionManager {
  public static let defaultRefreshMargin = 60

  private let refresher: any SessionRefreshing
  private let store: any SessionStore
  private let now: @Sendable () -> Date
  private let refreshMargin: Int

  private var session: AuthSession?
  /// Bumped on every sign-in, sign-out and expiry, so a refresh started before it is discarded.
  private var generation = 0
  private var inFlight: (id: UUID, task: Task<Result<AuthSession, AuthError>, Never>)?
  private var observers: [UUID: AsyncStream<AuthState>.Continuation] = [:]
  private var published: AuthState
  /// Callers waiting for the refresh in flight (tests use it to line up a race without sleeping).
  private(set) var refreshWaiters = 0

  public init(
    refresher: any SessionRefreshing,
    store: any SessionStore,
    refreshMargin: Int = SessionManager.defaultRefreshMargin,
    now: @escaping @Sendable () -> Date = { Date() }
  ) {
    self.refresher = refresher
    self.store = store
    self.refreshMargin = refreshMargin
    self.now = now
    let stored = try? store.load()
    session = stored
    published = AuthState(stored)
  }

  // MARK: Reading

  public var state: AuthState { AuthState(session) }

  /// The session as it is now (no refresh). For display; ask `validAccessToken()` for requests.
  public var currentSession: AuthSession? { session }

  /// The current state, then every change. Ends when the consumer stops iterating.
  public func states() -> AsyncStream<AuthState> {
    let (stream, continuation) = AsyncStream.makeStream(of: AuthState.self)
    let id = UUID()
    observers[id] = continuation
    continuation.yield(published)
    continuation.onTermination = { [weak self] _ in
      Task { await self?.removeObserver(id) }
    }
    return stream
  }

  // MARK: Tokens

  /// An access token good for at least `refreshMargin` seconds when the network allows (else the
  /// current one while it has not expired). Throws `.signedOut` without a session,
  /// `.sessionExpired` when the refresh token was rejected, `.offline` etc. otherwise.
  public func validAccessToken() async throws(AuthError) -> String {
    guard let current = session else { throw .signedOut }
    if !current.needsRefresh(at: now(), margin: refreshMargin) { return current.accessToken }
    return try await refreshed(from: current, allowStale: true).accessToken
  }

  /// Refresh now, whatever the expiry says: the app API answered 401 for the current token.
  public func forceRefresh() async throws(AuthError) -> String {
    guard let current = session else { throw .signedOut }
    return try await refreshed(from: current, allowStale: false).accessToken
  }

  // MARK: Changing who is signed in

  /// Stores a new session (after an email link or a passkey). Nothing changes when the Keychain
  /// refuses it (a misconfigured entitlement should fail loudly, not sign in for one launch).
  public func signIn(_ new: AuthSession) throws(KeychainError) {
    try store.save(new)
    generation += 1
    inFlight = nil
    session = new
    publish()
  }

  /// Stores `new` only when nobody is signed in, in one step, so two sign-in routes finishing at once
  /// never overwrite each other. Returns the session already signed in (and stores nothing), or nil
  /// when `new` was stored.
  public func signInIfSignedOut(_ new: AuthSession) throws(KeychainError) -> AuthSession? {
    if let current = session { return current }
    try signIn(new)
    return nil
  }

  /// Signs this phone out: forgets the session first (never waits for the network), then asks
  /// GoTrue to revoke the refresh token, best effort.
  public func signOut() async {
    let current = session
    forget()
    if let current {
      try? await refresher.signOut(accessToken: current.accessToken)
    }
  }

  /// Forgets the session without telling GoTrue: after the account was deleted, every session
  /// ended with it on the server, so there is nothing left to revoke (and no call to make).
  public func signOutLocally() {
    forget()
  }

  /// Re-reads the store: another process may have refreshed, signed in or signed out.
  public func reload() {
    let stored: AuthSession?
    do {
      stored = try store.load()
    } catch {
      return  // unreadable for now (locked before first unlock): keep what we have
    }
    guard stored != session else { return }
    generation += 1
    inFlight = nil
    session = stored
    publish()
  }

  // MARK: Refresh

  private func refreshed(from current: AuthSession, allowStale: Bool) async throws(AuthError)
    -> AuthSession
  {
    let task = inFlight?.task ?? startRefresh(from: current)
    refreshWaiters += 1
    let result = await task.value
    refreshWaiters -= 1
    switch result {
    case .success(let fresh):
      return fresh
    case .failure(let error):
      // Offline, 5xx, rate limited: the current token is still good until it expires.
      if allowStale, error != .sessionExpired, error != .signedOut, error != .cancelled,
        let still = session, still == current, still.secondsRemaining(at: now()) > 0
      {
        return still
      }
      throw error
    }
  }

  private func startRefresh(from current: AuthSession) -> Task<Result<AuthSession, AuthError>, Never> {
    // Another process may already have rotated the token: adopt its fresher session.
    if let stored = try? store.load(), stored.userId == current.userId,
      stored.refreshToken != current.refreshToken,
      !stored.needsRefresh(at: now(), margin: refreshMargin)
    {
      session = stored
      publish()
      return Task { .success(stored) }
    }
    let id = UUID()
    let started = generation
    let refresher = refresher
    let task = Task<Result<AuthSession, AuthError>, Never> {
      let result: Result<AuthSession, AuthError>
      do throws(AuthError) {
        result = .success(try await refresher.refresh(current.refreshToken))
      } catch {
        result = .failure(error)
      }
      return self.finishRefresh(id: id, started: started, from: current, result: result)
    }
    inFlight = (id, task)
    return task
  }

  /// Applies a finished refresh exactly once (it runs inside the shared task).
  private func finishRefresh(
    id: UUID, started: Int, from previous: AuthSession, result: Result<AuthSession, AuthError>
  ) -> Result<AuthSession, AuthError> {
    if inFlight?.id == id { inFlight = nil }
    guard started == generation else {
      // Signed out, or someone else signed in, while this refresh ran: its result is stale.
      return .failure(session == nil ? .signedOut : .cancelled)
    }
    switch result {
    case .success(let fresh):
      session = fresh
      try? store.save(fresh)
      publish()
      return .success(fresh)
    case .failure(.sessionExpired):
      // The share extension may have rotated the token between our read and GoTrue's answer.
      if let stored = try? store.load(), stored.userId == previous.userId,
        stored.refreshToken != previous.refreshToken
      {
        session = stored
        publish()
        return .success(stored)
      }
      forget()
      return .failure(.sessionExpired)
    case .failure(let error):
      return .failure(error)
    }
  }

  private func forget() {
    generation += 1
    inFlight = nil
    session = nil
    try? store.clear()
    publish()
  }

  // MARK: Observers

  private func publish() {
    let next = AuthState(session)
    guard next != published else { return }
    published = next
    for continuation in observers.values { continuation.yield(next) }
  }

  private func removeObserver(_ id: UUID) {
    observers[id] = nil
  }
}
