import Foundation
import Security
import Testing

@testable import NettKit

/// Whether this process may use the data-protection Keychain. `swift test` on a Mac runs without
/// an application identifier, so SecItem answers errSecMissingEntitlement there; on a signed host
/// (or a device) the real-Keychain test runs. Any other answer lets the test run and fail loudly.
enum KeychainProbe {
  static let usable: Bool = {
    let probe = SystemKeychain(service: "com.arnoandco.nett.tests.probe.\(UUID().uuidString)", accessGroup: nil)
    do throws(KeychainError) {
      try probe.set(Data([1]), for: "probe")
      try probe.remove("probe")
      return true
    } catch .missingEntitlement {
      return false
    } catch {
      return true
    }
  }()
}

@Suite("Storage: Keychain")
struct KeychainStoreTests {
  @Test("items are generic passwords of one service, never synced, readable after first unlock")
  func itemAttributes() {
    let keychain = SystemKeychain.session(accessGroup: KeychainItems.accessGroup)
    let identity = keychain.identity("supabase")
    #expect(identity[kSecClass as String] as? String == kSecClassGenericPassword as String)
    #expect(identity[kSecAttrService as String] as? String == "com.arnoandco.nett.session")
    #expect(identity[kSecAttrAccount as String] as? String == "supabase")
    #expect(identity[kSecAttrAccessGroup as String] as? String == "FMS4W53T57.com.arnoandco.nett.shared")
    #expect(identity[kSecAttrSynchronizable as String] as? Bool == false)
    #expect(identity[kSecUseDataProtectionKeychain as String] as? Bool == true)
    let attributes = SystemKeychain.attributes(Data([7]))
    #expect(attributes[kSecValueData as String] as? Data == Data([7]))
    #expect(
      attributes[kSecAttrAccessible as String] as? String
        == kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly as String)
  }

  @Test("the device item has its own service; no access group means the app's default")
  func deviceService() {
    let keychain = SystemKeychain.device(accessGroup: nil)
    #expect(keychain.identity("ingest")[kSecAttrService as String] as? String == "com.arnoandco.nett.device")
    #expect(keychain.identity("ingest")[kSecAttrAccessGroup as String] == nil)
  }

  @Test("Keychain statuses become plain errors")
  func statuses() {
    #expect(throws: Never.self) { try SystemKeychain.check(errSecSuccess) }
    #expect(throws: KeychainError.missingEntitlement) { try SystemKeychain.check(errSecMissingEntitlement) }
    #expect(throws: KeychainError.interactionNotAllowed) { try SystemKeychain.check(errSecInteractionNotAllowed) }
    #expect(throws: KeychainError.unexpectedStatus(errSecDuplicateItem)) { try SystemKeychain.check(errSecDuplicateItem) }
  }

  @Test("the in-memory Keychain stores, overwrites and removes by account")
  func inMemory() throws {
    let keychain = InMemoryKeychain()
    #expect(try keychain.data(for: "a") == nil)
    try keychain.set(Data([1]), for: "a")
    try keychain.set(Data([2]), for: "a")
    try keychain.set(Data([3]), for: "b")
    #expect(try keychain.data(for: "a") == Data([2]))
    try keychain.remove("a")
    try keychain.remove("missing")
    #expect(keychain.accounts == ["b"])
  }

  @Test(
    "the real Keychain stores, overwrites and removes an item",
    .enabled(
      if: KeychainProbe.usable,
      "skipped: this macOS test host has no keychain entitlement (errSecMissingEntitlement); runs on a signed host or device"
    ))
  func realKeychain() throws {
    let keychain = SystemKeychain(service: "com.arnoandco.nett.tests.\(UUID().uuidString)", accessGroup: nil)
    defer { try? keychain.remove("item") }
    #expect(try keychain.data(for: "item") == nil)
    try keychain.set(Data("one".utf8), for: "item")
    try keychain.set(Data("two".utf8), for: "item")
    #expect(try keychain.data(for: "item") == Data("two".utf8))
    try keychain.remove("item")
    #expect(try keychain.data(for: "item") == nil)
    try keychain.remove("item")
  }
}

@Suite("Storage: session and device items")
struct KeychainItemsTests {
  let session = AuthSession(accessToken: "access-1", refreshToken: "refresh-1", expiresAt: 1_796_003_600, userId: "user-a", email: "person@example.com")

  @Test("the session is camelCase JSON under account supabase, and reads back")
  func sessionItem() throws {
    let keychain = InMemoryKeychain()
    let store = KeychainSessionStore(keychain: keychain)
    #expect(try store.load() == nil)
    try store.save(session)
    #expect(keychain.accounts == ["supabase"])
    #expect(
      KitJSON.object(try keychain.data(for: "supabase"))
        == ["accessToken": "access-1", "refreshToken": "refresh-1", "expiresAt": 1_796_003_600, "userId": "user-a", "email": "person@example.com"])
    #expect(try store.load() == session)
    try store.clear()
    #expect(try store.load() == nil)
  }

  @Test("a session item that does not decode is deleted and read as signed out")
  func corruptSession() throws {
    let keychain = InMemoryKeychain(["supabase": Data(#"{"accessToken":"a"}"#.utf8)])
    #expect(try KeychainSessionStore(keychain: keychain).load() == nil)
    #expect(keychain.accounts.isEmpty)
  }

  @Test("the device item is { deviceId, token, userId, name } under account ingest")
  func deviceItem() throws {
    let keychain = InMemoryKeychain()
    let store = DeviceTokenStore(keychain: keychain)
    let device = StoredDevice(deviceId: "device-1", token: "nett_dev_" + String(repeating: "a", count: 32), userId: "user-a", name: "iPhone 14 Pro")
    try store.save(device)
    #expect(keychain.accounts == ["ingest"])
    #expect(
      KitJSON.object(try keychain.data(for: "ingest"))
        == ["deviceId": "device-1", "token": device.token, "userId": "user-a", "name": "iPhone 14 Pro"])
    #expect(try store.load() == device)
    try store.clear()
    #expect(try store.load() == nil)
  }

  @Test("a device item that does not decode is deleted")
  func corruptDevice() throws {
    let keychain = InMemoryKeychain(["ingest": Data("[]".utf8)])
    #expect(try DeviceTokenStore(keychain: keychain).load() == nil)
    #expect(keychain.accounts.isEmpty)
  }

  @Test("Keychain failures reach the caller")
  func failures() {
    struct Locked: KeychainStore {
      func data(for account: String) throws(KeychainError) -> Data? { throw .interactionNotAllowed }
      func set(_ data: Data, for account: String) throws(KeychainError) { throw .missingEntitlement }
      func remove(_ account: String) throws(KeychainError) { throw .interactionNotAllowed }
    }
    let store = KeychainSessionStore(keychain: Locked())
    #expect(throws: KeychainError.interactionNotAllowed) { try store.load() }
    #expect(throws: KeychainError.missingEntitlement) { try store.save(session) }
  }

  @Test("the device token never appears in a description")
  func redacted() {
    let device = StoredDevice(deviceId: "d", token: "nett_dev_secret", userId: "u", name: "iPhone")
    #expect(!String(describing: device).contains("secret"))
    #expect(!String(reflecting: device).contains("secret"))
  }
}
