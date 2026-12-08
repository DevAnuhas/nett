import Foundation
import Synchronization

/// Small settings this iPhone keeps for itself (not the server's profile): the app lock choice,
/// local onboarding progress, "Not now" on the passkey offer, whether text capture was stopped,
/// the push token last registered. Never a secret: tokens and sessions live in the Keychain.
public protocol PreferenceStore: Sendable {
  func data(forKey key: String) -> Data?
  func set(_ data: Data?, forKey key: String)
}

/// The app's `UserDefaults` (standard suite, never the App Group: widgets have no use for these).
public struct UserDefaultsPreferenceStore: PreferenceStore {
  private let suiteName: String?

  /// `suiteName` nil is `UserDefaults.standard`.
  public init(suiteName: String? = nil) {
    self.suiteName = suiteName
  }

  // `UserDefaults` is documented thread-safe but not `Sendable`; resolve it per call instead of
  // holding one across isolation domains.
  private var defaults: UserDefaults { suiteName.flatMap(UserDefaults.init(suiteName:)) ?? .standard }

  public func data(forKey key: String) -> Data? { defaults.data(forKey: key) }

  public func set(_ data: Data?, forKey key: String) {
    if let data { defaults.set(data, forKey: key) } else { defaults.removeObject(forKey: key) }
  }
}

/// Tests and previews.
public final class InMemoryPreferenceStore: PreferenceStore {
  private let values = Mutex<[String: Data]>([:])

  public init() {}

  public func data(forKey key: String) -> Data? { values.withLock { $0[key] } }

  public func set(_ data: Data?, forKey key: String) {
    values.withLock { $0[key] = data }
  }

  /// Every key currently set (tests check what sign-out clears).
  public var keys: Set<String> { values.withLock { Set($0.keys) } }
}

/// A typed key: the value is stored as JSON, so a value that no longer decodes (an older or newer
/// format) reads as nil instead of crashing.
public struct PreferenceKey<Value: Codable & Sendable>: Sendable {
  public let name: String

  public init(_ name: String) {
    self.name = name
  }
}

/// Typed access over a `PreferenceStore`, and the one list of keys the shell uses.
public struct Preferences: Sendable {
  public let store: any PreferenceStore

  public init(store: any PreferenceStore) {
    self.store = store
  }

  public static func inMemory() -> Preferences { Preferences(store: InMemoryPreferenceStore()) }

  public func value<Value>(_ key: PreferenceKey<Value>) -> Value? {
    guard let data = store.data(forKey: key.name) else { return nil }
    return try? JSONDecoder().decode(Value.self, from: data)
  }

  public func set<Value>(_ value: Value?, for key: PreferenceKey<Value>) {
    store.set(value.flatMap { try? JSONEncoder().encode($0) }, forKey: key.name)
  }

  public func remove<Value>(_ key: PreferenceKey<Value>) {
    store.set(nil, forKey: key.name)
  }
}

extension PreferenceKey {
  /// Per-user keys: progress made by one account never shows for another on the same iPhone.
  static func perUser(_ base: String, _ userId: String) -> PreferenceKey {
    PreferenceKey("\(base).\(userId.lowercased())")
  }
}

/// Every key the shell writes, in one place.
public enum PreferenceKeys {
  /// The app lock when it was one choice for the whole iPhone. Read once by the move to a choice
  /// per person (`AppLockMigration`), then removed.
  public static let legacyAppLock = PreferenceKey<AppLockSettings>("nett.appLock")
  /// Whose lock applies when Nett opens: the person signed in when it last ran.
  public static let appLockUser = PreferenceKey<String>("nett.appLock.launchUser")
  /// The move to per-person choices: present once it was made (`AppLockMigration`).
  public static let appLockMigration = PreferenceKey<AppLockMigration>("nett.appLock.migration")
  /// The passkey offer's "Not now" (this iPhone, any account, like the web's localStorage).
  public static let passkeyOfferNotNowUntil = PreferenceKey<Date>("nett.passkeyOffer.notNowUntil")
  /// The APNs token this iPhone last registered, so sign-out can remove it.
  public static let registeredPushToken = PreferenceKey<String>("nett.push.registeredToken")
  /// A token sign-out could not remove from the server: tried again at launch and before the next
  /// registration, and kept until the server confirms.
  public static let pendingPushRemoval = PreferenceKey<String>("nett.push.pendingRemoval")

  /// One person's app lock choice on this iPhone.
  public static func appLock(userId: String) -> PreferenceKey<AppLockSettings> {
    .perUser("nett.appLock.choice", userId)
  }

  /// Setup asked this person about the lock (or never will, on an iPhone without Face ID): never
  /// asked again.
  public static func appLockAsked(userId: String) -> PreferenceKey<Bool> {
    .perUser("nett.appLock.asked", userId)
  }

  public static func onboarding(userId: String) -> PreferenceKey<OnboardingLocalState> {
    .perUser("nett.onboarding", userId)
  }

  /// "Stop saving texts" was chosen: never recreate the device on its own.
  public static func captureStopped(userId: String) -> PreferenceKey<Bool> {
    .perUser("nett.capture.stopped", userId)
  }

  /// The AI notice's "Not now": the disclosure version it was said to, on this iPhone. A new version
  /// shows the notice again (`AINoticeModel`).
  public static func aiNoticeDismissed(userId: String) -> PreferenceKey<String> {
    .perUser("nett.ai.noticeDismissed", userId)
  }

  /// Removes every per-user key above for `userId`: once its account is deleted, its choices on
  /// this iPhone go too (a new account is a new user id, so none would ever be read again). A new
  /// per-user key belongs here as well.
  public static func removeAll(of userId: String, from preferences: Preferences) {
    preferences.remove(appLock(userId: userId))
    preferences.remove(appLockAsked(userId: userId))
    preferences.remove(onboarding(userId: userId))
    preferences.remove(captureStopped(userId: userId))
    preferences.remove(aiNoticeDismissed(userId: userId))
  }
}
