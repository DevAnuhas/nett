import Foundation
import Synchronization
import Testing

@testable import NettKit

/// A session store tests can inspect and break.
final class MemorySessionStore: SessionStore {
  private struct State {
    var session: AuthSession?
    var failLoad = false
    var failSave = false
    var saves = 0
    var clears = 0
  }

  private let state: Mutex<State>

  init(_ session: AuthSession? = nil) {
    state = Mutex(State(session: session))
  }

  var session: AuthSession? {
    get { state.withLock { $0.session } }
    set { state.withLock { $0.session = newValue } }
  }
  var saves: Int { state.withLock { $0.saves } }
  var clears: Int { state.withLock { $0.clears } }
  func failLoads(_ fail: Bool) { state.withLock { $0.failLoad = fail } }
  func failSaves(_ fail: Bool) { state.withLock { $0.failSave = fail } }

  func load() throws(KeychainError) -> AuthSession? {
    let (fail, session) = state.withLock { ($0.failLoad, $0.session) }
    if fail { throw .interactionNotAllowed }
    return session
  }

  func save(_ session: AuthSession) throws(KeychainError) {
    let fail = state.withLock { $0.failSave }
    if fail { throw .missingEntitlement }
    state.withLock {
      $0.session = session
      $0.saves += 1
    }
  }

  func clear() throws(KeychainError) {
    state.withLock {
      $0.session = nil
      $0.clears += 1
    }
  }
}

@Suite("Auth: SessionManager")
struct SessionManagerTests {
  let clock = TestClock()

  /// A session for the sample user expiring `seconds` from the test clock's now.
  func session(_ n: Int = 1, expiresIn seconds: Int, user: String = GoTrueSamples.userId) -> AuthSession {
    AuthSession(
      accessToken: "access-\(n)", refreshToken: "refresh-\(n)", expiresAt: clock.unixSeconds + seconds,
      userId: user, email: "person@example.com")
  }

  func manager(
    store: MemorySessionStore, transport: RecordingTransport
  ) -> SessionManager {
    let client = GoTrueClient(config: testConfig, transport: transport, now: clock.now)
    return SessionManager(refresher: client, store: store, now: clock.now)
  }

  static let refreshed = RecordingTransport.Reply.json(200, GoTrueSamples.session(access: "access-2", refresh: "refresh-2"))

  @Test("starts from the stored session and says who is signed in")
  func startsFromStore() async {
    let store = MemorySessionStore(session(expiresIn: 3600))
    let sessions = manager(store: store, transport: RecordingTransport([]))
    #expect(await sessions.state == .signedIn(userId: GoTrueSamples.userId, email: "person@example.com"))
    #expect(await sessions.currentSession?.accessToken == "access-1")
  }

  @Test("a token with time left is handed out without a request")
  func noRefreshNeeded() async throws {
    let transport = RecordingTransport([])
    let sessions = manager(store: MemorySessionStore(session(expiresIn: 3600)), transport: transport)
    #expect(try await sessions.validAccessToken() == "access-1")
    #expect(transport.requests.isEmpty)
  }

  @Test("exactly 60 s left is enough; 59 s refreshes")
  func marginBoundary() async throws {
    let transport = RecordingTransport([Self.refreshed])
    let sessions = manager(store: MemorySessionStore(session(expiresIn: 60)), transport: transport)
    #expect(try await sessions.validAccessToken() == "access-1")
    clock.advance(by: 1)
    #expect(try await sessions.validAccessToken() == "access-2")
    #expect(transport.requests.count == 1)
  }

  @Test("near expiry it refreshes with the stored refresh token and stores the rotated session")
  func refreshesNearExpiry() async throws {
    let store = MemorySessionStore(session(expiresIn: 30))
    let transport = RecordingTransport([Self.refreshed])
    let sessions = manager(store: store, transport: transport)
    #expect(try await sessions.validAccessToken() == "access-2")
    let request = try #require(transport.requests.first)
    #expect(request.url?.query == "grant_type=refresh_token")
    #expect(KitJSON.object(request.httpBody) == ["refresh_token": "refresh-1"])
    #expect(store.session?.refreshToken == "refresh-2")
    #expect(store.session?.expiresAt == clock.unixSeconds + 3600)
    // The fresh token is now good: no second request.
    #expect(try await sessions.validAccessToken() == "access-2")
    #expect(transport.requests.count == 1)
  }

  @Test("fifty callers at once share one refresh")
  func singleFlight() async throws {
    let gate = TestGate()
    let transport = RecordingTransport { _ in
      await gate.wait()
      return Self.refreshed
    }
    let sessions = manager(store: MemorySessionStore(session(expiresIn: 10)), transport: transport)
    let tokens = try await withThrowingTaskGroup(of: String.self) { group in
      for _ in 0..<50 { group.addTask { try await sessions.validAccessToken() } }
      // Every caller is parked on the same refresh before GoTrue answers.
      while await sessions.refreshWaiters < 50 { await Task.yield() }
      await gate.open()
      return try await group.reduce(into: [String]()) { $0.append($1) }
    }
    #expect(tokens.count == 50)
    #expect(Set(tokens) == ["access-2"])
    #expect(transport.requests.count == 1)
    #expect(await sessions.refreshWaiters == 0)
  }

  @Test("a rejected refresh token signs this phone out", arguments: [400, 401])
  func rejectedSignsOut(status: Int) async throws {
    let store = MemorySessionStore(session(expiresIn: 10))
    let transport = RecordingTransport([.json(status, #"{"code":"refresh_token_not_found","message":"Invalid Refresh Token"}"#)])
    let sessions = manager(store: store, transport: transport)
    var states = await sessions.states().makeAsyncIterator()
    #expect(await states.next() == .signedIn(userId: GoTrueSamples.userId, email: "person@example.com"))
    await #expect(throws: AuthError.sessionExpired) { try await sessions.validAccessToken() }
    #expect(await states.next() == .signedOut)
    #expect(await sessions.state == .signedOut)
    #expect(store.session == nil)
    await #expect(throws: AuthError.signedOut) { try await sessions.validAccessToken() }
  }

  @Test("offline with time left: the current token still works and the session stays")
  func offlineStale() async throws {
    let store = MemorySessionStore(session(expiresIn: 30))
    let transport = RecordingTransport([.failure(.offline)])
    let sessions = manager(store: store, transport: transport)
    #expect(try await sessions.validAccessToken() == "access-1")
    #expect(store.session?.accessToken == "access-1")
    #expect(store.clears == 0)
  }

  @Test("offline once expired: an offline error, and still signed in for later")
  func offlineExpired() async throws {
    let store = MemorySessionStore(session(expiresIn: -5))
    let transport = RecordingTransport([.failure(.offline), Self.refreshed])
    let sessions = manager(store: store, transport: transport)
    await #expect(throws: AuthError.offline) { try await sessions.validAccessToken() }
    #expect(await sessions.state != .signedOut)
    #expect(store.session != nil)
    // Back online: the same refresh token works.
    #expect(try await sessions.validAccessToken() == "access-2")
  }

  @Test("server errors and rate limits keep the session", arguments: [500, 503, 429])
  func transientKeeps(status: Int) async {
    let store = MemorySessionStore(session(expiresIn: -1))
    let sessions = manager(store: store, transport: RecordingTransport([.json(status, "{}")]))
    await #expect(throws: AuthError.self) { try await sessions.validAccessToken() }
    #expect(store.session != nil)
    #expect(await sessions.state != .signedOut)
  }

  @Test("after a 401 from the app API, a forced refresh never hands back the refused token")
  func forceRefresh() async throws {
    let transport = RecordingTransport([.failure(.offline), Self.refreshed])
    let sessions = manager(store: MemorySessionStore(session(expiresIn: 3600)), transport: transport)
    await #expect(throws: AuthError.offline) { try await sessions.forceRefresh() }
    #expect(try await sessions.forceRefresh() == "access-2")
    #expect(transport.requests.count == 2)
  }

  @Test("signing out while a refresh is in flight wins: its result is dropped")
  func signOutDuringRefresh() async throws {
    let gate = TestGate()
    let transport = RecordingTransport { request in
      if request.url?.path.hasSuffix("/logout") == true { return .empty(204) }
      await gate.wait()
      return Self.refreshed
    }
    let store = MemorySessionStore(session(expiresIn: 10))
    let sessions = manager(store: store, transport: transport)
    let pending = Task { try await sessions.validAccessToken() }
    while await sessions.refreshWaiters < 1 { await Task.yield() }
    await sessions.signOut()
    await gate.open()
    await #expect(throws: AuthError.signedOut) { try await pending.value }
    #expect(await sessions.state == .signedOut)
    #expect(store.session == nil)
  }

  @Test("signing out forgets first and revokes with the access token, even offline")
  func signOut() async throws {
    let store = MemorySessionStore(session(expiresIn: 3600))
    let transport = RecordingTransport([.failure(.offline)])
    let sessions = manager(store: store, transport: transport)
    await sessions.signOut()
    #expect(await sessions.state == .signedOut)
    #expect(store.session == nil)
    let request = try #require(transport.requests.first)
    #expect(request.url?.path == "/auth/v1/logout")
    #expect(request.header("Authorization") == "Bearer access-1")
  }

  @Test("signing out when signed out sends nothing")
  func signOutTwice() async {
    let transport = RecordingTransport([])
    let sessions = manager(store: MemorySessionStore(), transport: transport)
    await sessions.signOut()
    #expect(transport.requests.isEmpty)
    #expect(await sessions.state == .signedOut)
  }

  @Test("signing in stores the session and tells observers")
  func signIn() async throws {
    let store = MemorySessionStore()
    let sessions = manager(store: store, transport: RecordingTransport([]))
    var states = await sessions.states().makeAsyncIterator()
    #expect(await states.next() == .signedOut)
    try await sessions.signIn(session(expiresIn: 3600, user: "user-b"))
    #expect(await states.next() == .signedIn(userId: "user-b", email: "person@example.com"))
    #expect(store.session?.userId == "user-b")
  }

  @Test("a Keychain that refuses the session leaves nothing half signed in")
  func signInStoreFailure() async {
    let store = MemorySessionStore()
    store.failSaves(true)
    let sessions = manager(store: store, transport: RecordingTransport([]))
    await #expect(throws: KeychainError.missingEntitlement) {
      try await sessions.signIn(session(expiresIn: 3600))
    }
    #expect(await sessions.state == .signedOut)
  }

  @Test("a fresher session another process stored is adopted without a request")
  func adoptsOtherProcessRefresh() async throws {
    let store = MemorySessionStore(session(1, expiresIn: 10))
    let transport = RecordingTransport([])
    let sessions = manager(store: store, transport: transport)
    store.session = session(7, expiresIn: 3600)  // the share extension refreshed meanwhile
    #expect(try await sessions.validAccessToken() == "access-7")
    #expect(transport.requests.isEmpty)
  }

  @Test("a token rejected because another process rotated it does not sign out")
  func rejectedButRotatedElsewhere() async throws {
    let store = MemorySessionStore(session(1, expiresIn: 10))
    let rotated = session(9, expiresIn: 3600)
    let transport = RecordingTransport { _ in
      // The extension rotated the token while our refresh was on the wire.
      store.session = rotated
      return .json(400, #"{"code":"refresh_token_already_used"}"#)
    }
    let sessions = manager(store: store, transport: transport)
    #expect(try await sessions.validAccessToken() == "access-9")
    #expect(await sessions.state != .signedOut)
  }

  @Test("reload picks up a sign-out or sign-in made by another process")
  func reload() async throws {
    let store = MemorySessionStore(session(expiresIn: 3600))
    let sessions = manager(store: store, transport: RecordingTransport([]))
    store.session = nil
    await sessions.reload()
    #expect(await sessions.state == .signedOut)
    store.session = session(expiresIn: 3600, user: "user-c")
    await sessions.reload()
    #expect(await sessions.state == .signedIn(userId: "user-c", email: "person@example.com"))
  }

  @Test("a store locked before first unlock keeps what is in memory")
  func reloadLocked() async {
    let store = MemorySessionStore(session(expiresIn: 3600))
    let sessions = manager(store: store, transport: RecordingTransport([]))
    store.failLoads(true)
    await sessions.reload()
    #expect(await sessions.state != .signedOut)
  }

  @Test("observers see each change once, and only changes")
  func stateStream() async throws {
    let store = MemorySessionStore()
    let sessions = manager(store: store, transport: RecordingTransport([.empty(204)]))
    var states = await sessions.states().makeAsyncIterator()
    #expect(await states.next() == .signedOut)
    try await sessions.signIn(session(1, expiresIn: 3600))
    try await sessions.signIn(session(2, expiresIn: 3600))  // same person: no new state
    await sessions.signOut()
    #expect(await states.next() == .signedIn(userId: GoTrueSamples.userId, email: "person@example.com"))
    #expect(await states.next() == .signedOut)
  }
}
