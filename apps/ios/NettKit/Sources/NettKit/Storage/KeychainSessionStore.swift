import Foundation

/// The session as JSON in one Keychain item: service `com.arnoandco.nett.session`, account
/// `supabase` (docs/ios/ARCHITECTURE.md §3.3). An item that does not decode is deleted and read as
/// signed out: a half-written or foreign value must never become a session.
public struct KeychainSessionStore: SessionStore {
  private let item: KeychainJSONItem<AuthSession>

  public init(keychain: any KeychainStore, account: String = KeychainItems.sessionAccount) {
    item = KeychainJSONItem(keychain: keychain, account: account)
  }

  /// The real one, in the shared access group.
  public static func system(accessGroup: String?) -> KeychainSessionStore {
    KeychainSessionStore(keychain: SystemKeychain.session(accessGroup: accessGroup))
  }

  public func load() throws(KeychainError) -> AuthSession? { try item.load() }
  public func save(_ session: AuthSession) throws(KeychainError) { try item.save(session) }
  public func clear() throws(KeychainError) { try item.clear() }
}

/// This install's ingest device (§5): written once on the first sign-in, read by the Save to nett
/// intent. The token is write-only (it can only send texts) but still a secret.
public struct StoredDevice: Codable, Sendable, Equatable, CustomStringConvertible,
  CustomDebugStringConvertible
{
  public var deviceId: String
  public var token: String
  public var userId: String
  /// The marketing model it was created with ("iPhone 14 Pro").
  public var name: String
  /// A sent Stop may still revoke this device. Registration must replace it before using capture again.
  var revocationRequested: Bool? = nil

  public init(deviceId: String, token: String, userId: String, name: String) {
    self.deviceId = deviceId
    self.token = token
    self.userId = userId
    self.name = name
  }

  public var description: String {
    "StoredDevice(deviceId: \(deviceId), name: \(name), token: <redacted>)"
  }
  public var debugDescription: String { description }
}

/// The device and optional revocation marker as JSON in service `com.arnoandco.nett.device`,
/// account `ingest`. Keychain items outlive an uninstall; `DeviceRegistration` decides how to reuse them.
public struct DeviceTokenStore: Sendable {
  private let item: KeychainJSONItem<StoredDevice>

  public init(keychain: any KeychainStore, account: String = KeychainItems.deviceAccount) {
    item = KeychainJSONItem(keychain: keychain, account: account)
  }

  public static func system(accessGroup: String?) -> DeviceTokenStore {
    DeviceTokenStore(keychain: SystemKeychain.device(accessGroup: accessGroup))
  }

  public func load() throws(KeychainError) -> StoredDevice? { try item.load() }
  public func save(_ device: StoredDevice) throws(KeychainError) { try item.save(device) }
  public func clear() throws(KeychainError) { try item.clear() }
}

/// One Codable value as JSON in one Keychain item; undecodable items are removed.
struct KeychainJSONItem<Value: Codable & Sendable>: Sendable {
  let keychain: any KeychainStore
  let account: String

  func load() throws(KeychainError) -> Value? {
    guard let data = try keychain.data(for: account) else { return nil }
    guard let value = try? JSONDecoder().decode(Value.self, from: data) else {
      try keychain.remove(account)
      return nil
    }
    return value
  }

  func save(_ value: Value) throws(KeychainError) {
    let data: Data
    do {
      data = try HTTPRequestBuilder.jsonEncoder().encode(value)
    } catch {
      throw .unexpectedStatus(errSecParam)
    }
    try keychain.set(data, for: account)
  }

  func clear() throws(KeychainError) {
    try keychain.remove(account)
  }
}
