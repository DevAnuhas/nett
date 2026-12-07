import Foundation
import Synchronization
import Testing

@testable import NettKit

/// Builders for the shell's feature tests. Everything is made per test: no shared mutable state.
enum Shell {
  static let userId = SampleData.Ids.user
  static let otherUser = "00000000-0000-4000-8000-0000000000bb"
  /// A device token in the server's format (the mock's tokens are not).
  static func usableToken(_ seed: Character = "a") -> String { "nett_dev_" + String(repeating: seed, count: 32) }

  static let freshOnboarding = OnboardingState(
    accountsDone: false, shortcutDone: false, firstImportDone: false, agentDone: false, dismissed: false,
    continued: SetupSteps(accountsDone: false, shortcutDone: false, firstImportDone: false, agentDone: false))

  static func profile(
    userId: String = Shell.userId, onboarding: OnboardingState = Shell.freshOnboarding, isDemo: Bool = false,
    threshold: Int = 5_000, trackFrom: String? = "2026-08-01"
  ) -> ProfileView {
    ProfileView(
      userId: userId, email: "owner@example.invalid", displayName: "Dilani", baseCurrency: "LKR",
      timeZone: "Asia/Colombo", pushThresholdMajor: threshold, digestHour: 20, cashCheckWeekday: 0,
      onboarding: onboarding, isDemo: isDemo, trackFrom: trackFrom)
  }

  /// A session for `userId` that stays valid for an hour of the test clock.
  static func session(userId: String = Shell.userId, clock: TestClock) -> AuthSession {
    AuthSession(
      accessToken: "access-1", refreshToken: "refresh-1", expiresAt: clock.unixSeconds + 3600, userId: userId,
      email: "owner@example.invalid")
  }

  /// GoTrue over a scripted transport, and a session manager signed in (or not).
  static func auth(
    _ replies: [RecordingTransport.Reply], signedIn: Bool = true, userId: String = Shell.userId, clock: TestClock,
    authTransport: RecordingTransport? = nil
  ) -> (client: GoTrueClient, sessions: SessionManager, transport: RecordingTransport, store: MemorySessionStore) {
    let transport = authTransport ?? RecordingTransport(replies)
    let client = GoTrueClient(config: testConfig, transport: transport, now: clock.now)
    let store = MemorySessionStore(signedIn ? session(userId: userId, clock: clock) : nil)
    let sessions = SessionManager(refresher: client, store: store, now: clock.now)
    return (client, sessions, transport, store)
  }

  /// A registrar over the mock API that hands out tokens in the server's format.
  static func registrar(
    api: MockNettAPI, store: DeviceTokenStore, sessions: SessionManager? = nil,
    beforeList: (@Sendable () async -> Void)? = nil, beforeCreate: (@Sendable () async -> Void)? = nil
  ) -> DeviceRegistrar {
    let created = Counter()
    return DeviceRegistrar(
      store: store, sessions: sessions,
      listDevices: {
        await beforeList?()
        return try await api.devices().map { ServerDevice(id: $0.id, revoked: $0.revokedAt != nil) }
      },
      createDevice: { name in
        await beforeCreate?()
        let made = try await api.createDevice(name: name)
        let seed = Character(String(created.next() % 10))
        return DeviceRegistrar.Created(id: made.item.id, token: usableToken(seed))
      },
      revokeDevice: { id in try await api.revokeDevice(id: id) })
  }

  static func deviceStore() -> DeviceTokenStore { DeviceTokenStore(keychain: InMemoryKeychain()) }

  /// An ingest gate whose transport answers `replies` in order (and records the requests).
  static func ingest(_ replies: [RecordingTransport.Reply], clock: TestClock) -> (IngestGate, RecordingTransport) {
    let transport = RecordingTransport(replies)
    let client = IngestClient(
      url: URL(string: "https://project.supabase.test/functions/v1/ingest")!, transport: transport,
      timeZone: TimeZone(identifier: "Asia/Colombo")!)
    return (IngestGate(client: client, now: clock.now), transport)
  }

  /// A fake passkey sheet: returns `result`, or throws `error`, and counts the calls.
  final class Sheet: Sendable {
    private let calls = Mutex(0)
    let error: AuthError?

    init(error: AuthError? = nil) {
      self.error = error
    }

    var count: Int { calls.withLock { $0 } }

    @MainActor
    func register(_ options: PasskeyCreationOptions) async throws(AuthError) -> PasskeyRegistration {
      calls.withLock { $0 += 1 }
      if let error { throw error }
      return PasskeyRegistration(
        credentialId: Data([1, 2, 3]), clientDataJSON: Data("{}".utf8), attestationObject: Data([9]))
    }

    @MainActor
    func assert(_ options: PasskeyRequestOptions) async throws(AuthError) -> PasskeyAssertion {
      calls.withLock { $0 += 1 }
      if let error { throw error }
      return PasskeyAssertion(
        credentialId: Data([1]), clientDataJSON: Data("{}".utf8), authenticatorData: Data([2]),
        signature: Data([3]), userHandle: nil)
    }
  }

  static func fixture(_ name: String) -> String {
    (try? String(decoding: KitRepo.fixture("auth/\(name).json"), as: UTF8.self)) ?? "{}"
  }

  static let passkeyListJSON = """
    [{ "id": "11111111-1111-4111-8111-111111111111", "friendly_name": "iPhone", "created_at": "2026-11-01T09:00:00Z", "last_used_at": "2026-12-03T10:00:00.123Z" },
     { "id": "22222222-2222-4222-8222-222222222222", "friendly_name": null, "created_at": "2025-06-01T09:00:00Z", "last_used_at": null }]
    """

  static let addedPasskeyJSON = """
    { "id": "33333333-3333-4333-8333-333333333333", "friendly_name": "iPhone 14 Pro", "created_at": "2026-12-04T09:00:00Z", "last_used_at": null }
    """
}

final class Counter: Sendable {
  private let value = Mutex(0)

  func next() -> Int {
    value.withLock { count in
      count += 1
      return count
    }
  }
}

/// Push permission answers, scripted.
final class FakePermissions: PushPermissionProviding {
  private let state: Mutex<(current: PushPermission, afterRequest: PushPermission, requests: Int)>

  init(current: PushPermission, afterRequest: PushPermission = .allowed) {
    state = Mutex((current, afterRequest, 0))
  }

  var requests: Int { state.withLock { $0.requests } }

  func current() async -> PushPermission { state.withLock { $0.current } }

  func request() async -> PushPermission {
    state.withLock { state in
      state.requests += 1
      state.current = state.afterRequest
      return state.afterRequest
    }
  }
}
