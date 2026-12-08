import Foundation
import Security
import Synchronization

/// One Keychain service: items keyed by account. `SystemKeychain` is the real one; tests and
/// previews use `InMemoryKeychain`.
public protocol KeychainStore: Sendable {
  func data(for account: String) throws(KeychainError) -> Data?
  func set(_ data: Data, for account: String) throws(KeychainError)
  /// Removing an item that is not there is not an error.
  func remove(_ account: String) throws(KeychainError)
}

public enum KeychainError: Error, Equatable, Sendable {
  /// The app lacks the keychain entitlement (errSecMissingEntitlement): a signing problem, or a
  /// macOS test host without an application identifier.
  case missingEntitlement
  /// The device has not been unlocked since it started (AfterFirstUnlock items are not readable yet).
  case interactionNotAllowed
  /// The app has a confirmed deletion for this session's account.
  case sessionDiscarded
  case unexpectedStatus(OSStatus)
}

/// Item names nett uses (docs/ios/ARCHITECTURE.md §3.3, §5).
public enum KeychainItems {
  /// `$(AppIdentifierPrefix)com.arnoandco.nett.shared`: the app, widgets and share extension.
  public static let accessGroup = "FMS4W53T57.com.arnoandco.nett.shared"
  public static let sessionService = "com.arnoandco.nett.session"
  public static let sessionAccount = "supabase"
  /// The pending PKCE sign-in (15 minutes, single use). Same service as the session.
  public static let pendingPKCEAccount = "pkce"
  public static let deviceService = "com.arnoandco.nett.device"
  public static let deviceAccount = "ingest"
}

/// A Keychain held in memory: for tests and previews. Thread-safe.
public final class InMemoryKeychain: KeychainStore {
  private let items = Mutex<[String: Data]>([:])

  public init(_ items: [String: Data] = [:]) {
    self.items.withLock { $0 = items }
  }

  public func data(for account: String) throws(KeychainError) -> Data? {
    items.withLock { $0[account] }
  }

  public func set(_ data: Data, for account: String) throws(KeychainError) {
    items.withLock { $0[account] = data }
  }

  public func remove(_ account: String) throws(KeychainError) {
    _ = items.withLock { $0.removeValue(forKey: account) }
  }

  /// Every account currently stored (for tests).
  public var accounts: [String] {
    items.withLock { $0.keys.sorted() }
  }
}
