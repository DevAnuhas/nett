import Foundation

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
  /// The stored device is this user's and still active, but its stored token is unusable:
  /// revoke it first, then create one, so this install never has two active devices.
  case replace(revokeId: String)
}

/// "Never two devices per install" (docs/ios/ARCHITECTURE.md §5). Keychain items outlive an
/// uninstall, so a stored item may belong to another user or a device revoked meanwhile.
public enum DeviceRegistration {
  /// Pure: the stored item, who is signed in now, and what the server lists. Only a device this
  /// install stored is ever revoked; another user's device cannot be (its owner signs it out).
  public static func decide(
    stored: StoredDevice?, currentUserId: String, serverDevices: [ServerDevice]
  ) -> DeviceRegistrationDecision {
    guard let stored, stored.userId == currentUserId else { return .create }
    let listed = serverDevices.first { $0.id.lowercased() == stored.deviceId.lowercased() }
    guard let listed, !listed.revoked else { return .create }
    return isUsableToken(stored.token) ? .reuse(stored) : .replace(revokeId: listed.id)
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
  private let listDevices: @Sendable () async throws -> [ServerDevice]
  private let createDevice: @Sendable (_ name: String) async throws -> Created
  private let revokeDevice: @Sendable (_ id: String) async throws -> Void
  private var inFlight: (id: UUID, userId: String, task: Task<StoredDevice, any Error>)?

  public init(
    store: DeviceTokenStore,
    listDevices: @escaping @Sendable () async throws -> [ServerDevice],
    createDevice: @escaping @Sendable (_ name: String) async throws -> Created,
    revokeDevice: @escaping @Sendable (_ id: String) async throws -> Void
  ) {
    self.store = store
    self.listDevices = listDevices
    self.createDevice = createDevice
    self.revokeDevice = revokeDevice
  }

  /// This install's device for `userId`, reused or created (named `name`, e.g. the model).
  public func ensureDevice(userId: String, name: String) async throws -> StoredDevice {
    if let running = inFlight {
      if running.userId == userId { return try await running.task.value }
      // Another person's registration (a sign-out and sign-in in between): let it finish, then
      // decide afresh for this one.
      _ = try? await running.task.value
      return try await ensureDevice(userId: userId, name: name)
    }
    let id = UUID()
    let task = Task { try await self.register(userId: userId, name: name) }
    inFlight = (id, userId, task)
    defer { if inFlight?.id == id { inFlight = nil } }
    return try await task.value
  }

  private func register(userId: String, name: String) async throws -> StoredDevice {
    let stored = try store.load()
    let decision = DeviceRegistration.decide(
      stored: stored, currentUserId: userId, serverDevices: try await listDevices())
    switch decision {
    case .reuse(let device):
      return device
    case .replace(let revokeId):
      try await revokeDevice(revokeId)
    case .create:
      break
    }
    // A stale item (another user's token) must not outlive this decision, even if creating fails.
    try store.clear()
    let created = try await createDevice(name)
    let device = StoredDevice(deviceId: created.id, token: created.token, userId: userId, name: name)
    do {
      try store.save(device)
    } catch {
      // Unstorable means unusable: revoke it rather than leave an orphan active device.
      try? await revokeDevice(created.id)
      throw error
    }
    return device
  }
}
