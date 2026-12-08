import Foundation
import Security

/// The real Keychain: generic-password items of one service, in an optional shared access group,
/// readable after the first unlock, never synced and never restored to another phone
/// (`kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`, docs/ios/ARCHITECTURE.md §3.3).
public struct SystemKeychain: KeychainStore {
  public let service: String
  /// `$(AppIdentifierPrefix)…shared` in the app and its extensions (read from Info.plist: the
  /// identifiers are set in one xcconfig); nil uses the app's default group.
  public let accessGroup: String?

  public init(service: String, accessGroup: String?) {
    self.service = service
    self.accessGroup = accessGroup
  }

  /// The session item's service (§3.3).
  public static func session(accessGroup: String?) -> SystemKeychain {
    SystemKeychain(service: KeychainItems.sessionService, accessGroup: accessGroup)
  }

  /// The ingest device item's service (§5).
  public static func device(accessGroup: String?) -> SystemKeychain {
    SystemKeychain(service: KeychainItems.deviceService, accessGroup: accessGroup)
  }

  public func data(for account: String) throws(KeychainError) -> Data? {
    var query = identity(account)
    query[kSecReturnData as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    var result: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    if status == errSecItemNotFound { return nil }
    try Self.check(status)
    guard let data = result as? Data else { throw .unexpectedStatus(errSecDecode) }
    return data
  }

  public func set(_ data: Data, for account: String) throws(KeychainError) {
    let attributes = Self.attributes(data)
    let status = SecItemUpdate(identity(account) as CFDictionary, attributes as CFDictionary)
    if status == errSecItemNotFound {
      let add = identity(account).merging(attributes) { _, new in new }
      try Self.check(SecItemAdd(add as CFDictionary, nil))
      return
    }
    try Self.check(status)
  }

  public func remove(_ account: String) throws(KeychainError) {
    let status = SecItemDelete(identity(account) as CFDictionary)
    if status == errSecItemNotFound { return }
    try Self.check(status)
  }

  /// What names one item (exposed for tests: the attributes are the contract).
  func identity(_ account: String) -> [String: Any] {
    var query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: account,
      kSecAttrSynchronizable as String: false,
    ]
    if let accessGroup { query[kSecAttrAccessGroup as String] = accessGroup }
    #if os(macOS)
      // The iOS-style Keychain on a Mac (Mac Catalyst, tests): same semantics as the phone.
      query[kSecUseDataProtectionKeychain as String] = true
    #endif
    return query
  }

  /// What is written: the value, and when it may be read.
  static func attributes(_ data: Data) -> [String: Any] {
    [
      kSecValueData as String: data,
      kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
    ]
  }

  static func check(_ status: OSStatus) throws(KeychainError) {
    switch status {
    case errSecSuccess: return
    case errSecMissingEntitlement: throw .missingEntitlement
    case errSecInteractionNotAllowed: throw .interactionNotAllowed
    default: throw .unexpectedStatus(status)
    }
  }
}
