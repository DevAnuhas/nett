import Foundation
import Synchronization

/// A device as `GET /v1/devices` lists it, reduced to what the decision needs (the app maps its
/// `DeviceView` to this: `revokedAt != nil` is revoked).
public struct ServerDevice: Sendable, Equatable {
  public var id: String
  public var revoked: Bool

  public init(id: String, revoked: Bool) {
    self.id = id
    self.revoked = revoked
  }
}

/// What to do about this install's ingest device after a sign-in or at launch.
public enum DeviceRegistrationDecision: Sendable, Equatable {
  /// The stored device is this user's and still active: keep using it.
  case reuse(StoredDevice)
  /// Nothing usable is stored (none, another user's, revoked, or gone from the server): discard
  /// any stored item and create a device.
  case create
  /// The stored device is this user's and still active, but cannot be reused. Revoke it before
  /// creating another so this install never has two active devices.
  case replace(revokeId: String)
}

/// "Never two devices per install" (docs/ios/ARCHITECTURE.md §5). Keychain items outlive an
/// uninstall, so a stored item may belong to another user or a device revoked meanwhile.
public enum DeviceRegistration {
  /// Pure: the stored item, who is signed in now, and what the server lists. Only a device this
  /// install stored is ever revoked; another user's device cannot be (its owner signs it out).
  public static func decide(
    stored: StoredDevice?, currentUserId: String, serverDevices: [ServerDevice], retiringDeviceIds: Set<String> = []
  ) -> DeviceRegistrationDecision {
    guard let stored, stored.userId == currentUserId else { return .create }
    let listed = serverDevices.first { $0.id.lowercased() == stored.deviceId.lowercased() }
    guard let listed, !listed.revoked else { return .create }
    let retiring = stored.revocationRequested == true
      || retiringDeviceIds.contains { $0.lowercased() == listed.id.lowercased() }
    guard !retiring, isUsableToken(stored.token) else { return .replace(revokeId: listed.id) }
    return .reuse(stored)
  }

  /// `nett_dev_` + 32 base62 characters (packages/server/src/platform/tokens.ts).
  public static func isUsableToken(_ token: String) -> Bool {
    token.wholeMatch(of: /nett_dev_[0-9A-Za-z]{32}/) != nil
  }
}

/// Carries out the decision against the app API (passed in as closures, so this needs no API
/// types) and the Keychain. One registration at a time: a second caller waits for the first and
/// gets the same device, so two screens asking at once never create two devices.
public actor DeviceRegistrar {
  struct CaptureRequest: Equatable, Sendable {
    let session: SessionIdentity?
    let revision: UInt64
    let retiringDeviceIds: Set<String>
  }

  enum CaptureIntent: Sendable {
    case read
    case automatic(@Sendable () -> Bool)
    case start(@Sendable () -> Void)
  }

  private struct StopTarget: Equatable, Sendable {
    let userId: String
    let session: SessionIdentity?
    let deviceId: String
  }

  private struct CaptureState {
    var revision: UInt64 = 0
    var stopping: StopTarget?
    var pendingStops: [StopTarget] = []
  }

  /// What `POST /v1/devices` returned: the new device's id and its token (shown once).
  public struct Created: Sendable, Equatable {
    public var id: String
    public var token: String

    public init(id: String, token: String) {
      self.id = id
      self.token = token
    }
  }

  private let store: DeviceTokenStore
  private let sessions: SessionManager?
  private let listDevices: @Sendable () async throws -> [ServerDevice]
  private let createDevice: @Sendable (_ name: String) async throws -> Created
  private let revokeDevice: @Sendable (_ id: String) async throws -> Void
  private let capture = Mutex(CaptureState())
  private var inFlight: (id: UUID, userId: String, request: CaptureRequest, task: Task<StoredDevice, any Error>)?

  public init(
    store: DeviceTokenStore, sessions: SessionManager? = nil,
    listDevices: @escaping @Sendable () async throws -> [ServerDevice],
    createDevice: @escaping @Sendable (_ name: String) async throws -> Created,
    revokeDevice: @escaping @Sendable (_ id: String) async throws -> Void
  ) {
    self.store = store
    self.sessions = sessions
    self.listDevices = listDevices
    self.createDevice = createDevice
    self.revokeDevice = revokeDevice
  }

  /// This install's device for `userId`, reused or created (named `name`, e.g. the model).
  public func ensureDevice(userId: String, name: String) async throws -> StoredDevice {
    let request = try await captureRequest(for: userId, intent: .automatic { true })
    return try await ensureDevice(userId: userId, name: name, request: request)
  }

  func captureRequest(for userId: String, intent: CaptureIntent) async throws -> CaptureRequest {
    let session = try await captureSession(for: userId)
    return try await withLocalCapture(session) {
      try self.capture.withLock { state in
        switch intent {
        case .read:
          break
        case .automatic(let wanted):
          guard wanted(), state.stopping?.userId != userId || state.stopping?.session != session else {
            throw CancellationError()
          }
        case .start(let resume):
          state.revision &+= 1
          state.stopping = nil
          resume()
        }
        // A Stop already sent to the server can revoke this account's device even after re-sign-in.
        let retiring = state.pendingStops.filter { $0.userId == userId }
        return CaptureRequest(session: session, revision: state.revision, retiringDeviceIds: Set(retiring.map(\.deviceId)))
      }
    }
  }

  func withCurrentCapture<T: Sendable>(_ request: CaptureRequest, _ work: @Sendable () throws -> T) async throws -> T {
    try await withLocalCapture(request.session) {
      try self.capture.withLock { state in
        guard state.revision == request.revision else { throw CancellationError() }
        return try work()
      }
    }
  }

  /// A repeated Stop shares the first request's intent. Only a newer Start supersedes it.
  func stopDevice(
    userId: String, deviceId: String, revoke: @Sendable () async throws -> Void, markStopped: @Sendable () -> Void
  ) async throws -> Bool {
    let session = try await captureSession(for: userId)
    let target = StopTarget(userId: userId, session: session, deviceId: deviceId.lowercased())
    let request = try await withLocalCapture(session) { [store] in
      try self.capture.withLock { state in
        if state.stopping != target {
          guard var stored = try store.load(), stored.userId == userId,
            stored.deviceId.lowercased() == target.deviceId
          else { throw CancellationError() }
          // Persist before sending DELETE so the exclusion survives a lost reply or app exit.
          if stored.revocationRequested != true {
            stored.revocationRequested = true
            try store.save(stored)
          }
          state.revision &+= 1
          state.stopping = target
        }
        state.pendingStops.append(target)
        return CaptureRequest(session: session, revision: state.revision, retiringDeviceIds: [])
      }
    }
    defer {
      capture.withLock { state in
        if let index = state.pendingStops.firstIndex(of: target) { state.pendingStops.remove(at: index) }
        if state.stopping == target, !state.pendingStops.contains(target) { state.stopping = nil }
      }
    }
    try await SessionIdentity.$required.withValue(session) { try await revoke() }
    return try await withCurrentCapture(request) { [store] in
      if let stored = try store.load() {
        guard stored.userId == userId, stored.deviceId.lowercased() == deviceId.lowercased() else { return false }
        try store.clear()
      }
      markStopped()
      return true
    }
  }

  /// Sign-out has already closed new setup. Give an outstanding create time to revoke its result.
  func waitForRegistration(for session: SessionIdentity) async {
    guard let inFlight, inFlight.request.session == session else { return }
    _ = try? await inFlight.task.value
  }

  /// The same sign-in has to own the remote request and any local effects of its reply.
  private func captureSession(for userId: String) async throws -> SessionIdentity? {
    guard let sessions else { return nil }
    guard let current = await sessions.activeLocalSession(userId: userId),
      SessionIdentity.required == nil || SessionIdentity.required == current
    else { throw CancellationError() }
    return current
  }

  private func withLocalCapture<T: Sendable>(
    _ scope: SessionIdentity?, _ work: @Sendable () throws -> T
  ) async throws -> T {
    guard let sessions else { return try work() }
    guard let scope, let value = try await sessions.withActiveLocalSession(scope, work) else {
      throw CancellationError()
    }
    return value
  }

  func ensureDevice(userId: String, name: String, request: CaptureRequest) async throws -> StoredDevice {
    if let running = inFlight {
      if running.userId == userId, running.request == request { return try await running.task.value }
      // An older intent or sign-in is still registering. Let it finish before deciding again.
      _ = try? await running.task.value
      if inFlight?.id == running.id { inFlight = nil }
      return try await ensureDevice(userId: userId, name: name, request: request)
    }
    let id = UUID()
    let task = Task {
      try await SessionIdentity.$required.withValue(request.session) {
        try await self.register(userId: userId, name: name, request: request)
      }
    }
    inFlight = (id, userId, request, task)
    defer { if inFlight?.id == id { inFlight = nil } }
    return try await task.value
  }

  private func register(userId: String, name: String, request: CaptureRequest) async throws -> StoredDevice {
    let stored = try await withCurrentCapture(request) { [store] in try store.load() }
    let decision = DeviceRegistration.decide(
      stored: stored, currentUserId: userId, serverDevices: try await listDevices(),
      retiringDeviceIds: request.retiringDeviceIds)
    switch decision {
    case .reuse(let device):
      return try await withCurrentCapture(request) { device }
    case .replace(let revokeId):
      try await revokeDevice(revokeId)
    case .create:
      break
    }
    // A stale item (another user's token) must not outlive this decision, even if creating fails.
    try await withCurrentCapture(request) { [store] in try store.clear() }
    let created = try await createDevice(name)
    let device = StoredDevice(deviceId: created.id, token: created.token, userId: userId, name: name)
    do {
      try await withCurrentCapture(request) { [store] in try store.save(device) }
    } catch {
      // Unstorable means unusable: revoke it rather than leave an orphan active device.
      try? await revokeDevice(created.id)
      throw error
    }
    return device
  }
}
