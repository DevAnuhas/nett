import Foundation
import Observation

/// How long nett may stay in the background before it asks for Face ID again. The default (1
/// minute) is the owner's (D2, 4 Dec 2026); the choices are PROPOSED.
public enum AppLockDelay: Int, Codable, CaseIterable, Sendable, Identifiable {
  case immediately = 0
  case oneMinute = 60
  case fifteenMinutes = 900

  public static let `default`: AppLockDelay = .oneMinute

  public var id: Int { rawValue }
  public var seconds: TimeInterval { TimeInterval(rawValue) }

  public var label: String {
    switch self {
    case .immediately: "Immediately"
    case .oneMinute: "After 1 minute"
    case .fifteenMinutes: "After 15 minutes"
    }
  }
}

/// One person's choice on this iPhone (D2: a user choice, never mandatory). Kept per person, so
/// someone new here never inherits another person's choice; a stored choice always wins.
public struct AppLockSettings: Codable, Equatable, Sendable {
  public var isEnabled: Bool
  public var delay: AppLockDelay

  public init(isEnabled: Bool, delay: AppLockDelay = .default) {
    self.isEnabled = isEnabled
    self.delay = delay
  }

  /// Someone new to Nett on this iPhone (owner, 4 Dec 2026, refining D2): off; setup offers it.
  /// Not written as a choice until they make one.
  public static let newUser = AppLockSettings(isEnabled: false, delay: .default)

  /// What the build before per-person choices had in force with nothing stored: on. Someone who
  /// used that build keeps it, written as their choice (`AppLockMigration`): never unlocked by the
  /// update.
  public static let earlierDefault = AppLockSettings(isEnabled: true, delay: .default)
}

/// The move from one choice for the whole iPhone to one per person, made the first time this build
/// learns who is signed in (`AppLockModel.userDidChange`).
///
/// An install that ran the build before (it stored a choice, or opened with someone signed in)
/// keeps what that build had in force, `unclaimed` here until its owner takes it: the person signed
/// in at that first launch, or else the next person to sign in. It is then written as their own
/// choice. Anyone after that, and everyone on a fresh install, is new.
public struct AppLockMigration: Codable, Equatable, Sendable {
  /// The earlier build's choice, waiting for its owner; nil once taken, or when there was none.
  public var unclaimed: AppLockSettings?

  public init(unclaimed: AppLockSettings?) {
    self.unclaimed = unclaimed
  }
}

/// When to ask. Pure, so every rule is a test.
public enum AppLockPolicy {
  /// The settings in force: the person's choice, except that an iPhone with no passcode has
  /// nothing to unlock with, so there the lock is off whatever the choice (never a lock nobody can
  /// open). Nothing is written: once a passcode is set, the choice applies again.
  public static func effective(_ chosen: AppLockSettings, method: DeviceOwnerMethod) -> AppLockSettings {
    guard method == .unavailable else { return chosen }
    return AppLockSettings(isEnabled: false, delay: chosen.delay)
  }

  /// At launch (`backgroundedAt` nil) a lock that is on always asks. On return it asks once the
  /// app was away for at least the delay. A clock that went backwards (the time was changed while
  /// nett was away) asks too: never trust a negative duration to skip the lock.
  public static func requiresUnlock(settings: AppLockSettings, backgroundedAt: Date?, now: Date) -> Bool {
    guard settings.isEnabled else { return false }
    guard let backgroundedAt else { return true }
    let away = now.timeIntervalSince(backgroundedAt)
    return away < 0 || away >= settings.delay.seconds
  }

  /// The privacy cover hides what is on screen while locked, and in the app switcher while the
  /// lock is on.
  public static func showsPrivacyCover(settings: AppLockSettings, isActive: Bool, isLocked: Bool) -> Bool {
    isLocked || (settings.isEnabled && !isActive)
  }
}

/// What the device can unlock with, named for the button and the Settings row.
public enum DeviceOwnerMethod: Sendable, Equatable {
  case faceID
  case touchID
  case opticID
  /// No biometrics enrolled: the passcode.
  case passcode
  /// No passcode: the lock cannot be turned on.
  case unavailable

  public var name: String {
    switch self {
    case .faceID: "Face ID"
    case .touchID: "Touch ID"
    case .opticID: "Optic ID"
    case .passcode, .unavailable: "passcode"
    }
  }

  /// Face ID, Touch ID or Optic ID is set up (what setup offers the lock with).
  public var isBiometric: Bool {
    switch self {
    case .faceID, .touchID, .opticID: true
    case .passcode, .unavailable: false
    }
  }
}

/// What one ask came to.
public enum DeviceOwnerOutcome: Sendable, Equatable {
  case success
  /// The person closed the prompt, or the system did (another app came forward): stay quiet.
  case cancelled
  /// No passcode set, or biometrics locked out with no fallback.
  case unavailable
  case failed
}

/// Face ID / Touch ID / passcode (`LAContext.evaluatePolicy(.deviceOwnerAuthentication)` in the
/// app); tests pass a fake.
public protocol DeviceOwnerAuthenticating: Sendable {
  func method() -> DeviceOwnerMethod
  func authenticate(reason: String) async -> DeviceOwnerOutcome
}

/// The lock as the shell sees it: whether the app is locked, when to ask, the Settings choice and
/// setup's offer. Choices are kept per person (owner, 4 Dec 2026): the gate says who is signed in
/// (`userDidChange`), and the lock follows that person's choice. The app reports scene changes; the
/// clock is injected.
@MainActor
@Observable
public final class AppLockModel {
  /// The signed-in person whose choice is in force; nil while signed out (nothing to lock) and at
  /// launch until the gate has said.
  public private(set) var userId: String?
  /// That person's choice (or the new-user default). What is in force is `isEnabled`: off on an
  /// iPhone with no passcode.
  public private(set) var settings: AppLockSettings
  public private(set) var isLocked: Bool
  /// False at launch until the gate says who is signed in. Until then the lock covers the app if
  /// the person it last opened for has it on, but never asks.
  public private(set) var isResolved = false
  public private(set) var isAuthenticating = false
  /// Said under the Unlock button or the Settings toggle; nil when there is nothing to say.
  public private(set) var message: String?

  private let preferences: Preferences
  private let authenticator: any DeviceOwnerAuthenticating
  private let now: @Sendable () -> Date
  private var backgroundedAt: Date?

  public init(
    preferences: Preferences, authenticator: any DeviceOwnerAuthenticating,
    now: @escaping @Sendable () -> Date = { Date() }
  ) {
    self.preferences = preferences
    self.authenticator = authenticator
    self.now = now
    let launch = Self.launchSettings(preferences)
    settings = launch
    // A lock that is on covers from the first frame; with no passcode it is off (nothing could open it).
    let inForce = AppLockPolicy.effective(launch, method: authenticator.method())
    isLocked = AppLockPolicy.requiresUnlock(settings: inForce, backgroundedAt: nil, now: now())
  }

  /// What the lock assumes at launch, before the gate knows who is signed in: the choice of the
  /// person Nett last opened for; on the first launch of this build, what the build before had in
  /// force (an existing person is covered from the first frame); else nobody, so off.
  static func launchSettings(_ preferences: Preferences) -> AppLockSettings {
    if let user = preferences.value(PreferenceKeys.appLockUser) {
      return storedChoice(for: user, preferences) ?? .newUser
    }
    if preferences.value(PreferenceKeys.appLockMigration) == nil {
      // The first launch of this build: as the build before had it (its stored choice, or its
      // default, on). A fresh install looks the same until the gate says nobody is signed in.
      return preferences.value(PreferenceKeys.legacyAppLock) ?? .earlierDefault
    }
    return .newUser
  }

  public var method: DeviceOwnerMethod { authenticator.method() }

  /// Whether the lock is on right now: the choice, unless this iPhone has no passcode.
  public var isEnabled: Bool { inForce.isEnabled }

  /// The Settings footer under the lock rows when there is no message: what the lock does, or why
  /// it is off.
  public var explanation: String {
    method == .unavailable
      ? Self.noPasscodeExplanation
      : "The lock asks for \(method.name) when Nett opens and when you come back to it."
  }

  static let noPasscodeExplanation =
    "This iPhone has no passcode, so Nett can't lock. Set a passcode in the iPhone's Settings to use the lock."
  static let setPasscodeFirst = "Set a passcode in the iPhone's Settings first."

  private var inForce: AppLockSettings { AppLockPolicy.effective(settings, method: method) }

  /// "Unlock with Face ID", "Unlock with passcode".
  public var unlockLabel: String { "Unlock with \(method.name)" }

  public func showsPrivacyCover(isActive: Bool) -> Bool {
    AppLockPolicy.showsPrivacyCover(settings: inForce, isActive: isActive, isLocked: isLocked)
  }

  // MARK: Who is signed in

  /// The gate's word on who is signed in: once at launch (`restored`: the session Nett opened
  /// with), then at every sign-in and sign-out.
  ///
  /// - Signed out: nothing to protect, so unlocked; each person's choice stays for their return.
  /// - The session Nett opened with: locked when that person's lock is on, as the launch assumed.
  /// - A sign-in just now: not locked (they have just proved who they are); their choice applies
  ///   from the next return.
  public func userDidChange(to user: String?, restored: Bool) {
    let first = !isResolved
    isResolved = true
    migrateIfNeeded(restoredUser: restored ? user : nil)
    guard let user else {
      userId = nil
      settings = .newUser
      isLocked = false
      backgroundedAt = nil
      message = nil
      preferences.remove(PreferenceKeys.appLockUser)
      return
    }
    guard first || user != userId else { return }
    userId = user
    message = nil
    preferences.set(user, for: PreferenceKeys.appLockUser)
    settings = choice(for: user)
    isLocked = restored && AppLockPolicy.requiresUnlock(settings: inForce, backgroundedAt: nil, now: now())
  }

  /// A person's choice: what they stored; else the earlier build's choice if they are its owner
  /// (written as theirs); else the new-user default (off, not written).
  private func choice(for user: String) -> AppLockSettings {
    if let stored = Self.storedChoice(for: user, preferences) { return stored }
    if var migration = preferences.value(PreferenceKeys.appLockMigration), let earlier = migration.unclaimed {
      migration.unclaimed = nil
      preferences.set(migration, for: PreferenceKeys.appLockMigration)
      preferences.set(earlier, for: PreferenceKeys.appLock(userId: user))
      return earlier
    }
    return .newUser
  }

  /// A stored choice. One that no longer decodes (an older or newer format) counts as on: a lock is
  /// never dropped because its record changed shape.
  private static func storedChoice(for user: String, _ preferences: Preferences) -> AppLockSettings? {
    let key = PreferenceKeys.appLock(userId: user)
    guard preferences.store.data(forKey: key.name) != nil else { return nil }
    return preferences.value(key) ?? .earlierDefault
  }

  private static func hasLegacyChoice(_ preferences: Preferences) -> Bool {
    preferences.store.data(forKey: PreferenceKeys.legacyAppLock.name) != nil
  }

  /// The first time this build learns who is signed in: an install that ran the build before (a
  /// stored choice, or someone signed in) keeps that build's choice for its owner; one that never
  /// did has no owner to keep it for. Done once; the old one-iPhone choice is then removed.
  private func migrateIfNeeded(restoredUser: String?) {
    guard preferences.value(PreferenceKeys.appLockMigration) == nil else { return }
    let ranBefore = Self.hasLegacyChoice(preferences) || restoredUser != nil
    let earlier = preferences.value(PreferenceKeys.legacyAppLock) ?? .earlierDefault
    preferences.set(AppLockMigration(unclaimed: ranBefore ? earlier : nil), for: PreferenceKeys.appLockMigration)
    preferences.remove(PreferenceKeys.legacyAppLock)
  }

  // MARK: Setup's offer

  /// Whether setup asks this person "Lock Nett with Face ID?": someone new to the lock on this
  /// iPhone (no choice stored, never asked), not in the demo, on an iPhone with Face ID, Touch ID
  /// or Optic ID set up. Someone new here without them is not asked, now or later; the Settings
  /// switch is there for them.
  public func takeOffer(isDemo: Bool) -> Bool {
    guard let userId, !isDemo, Self.storedChoice(for: userId, preferences) == nil,
      preferences.value(PreferenceKeys.appLockAsked(userId: userId)) != true
    else { return false }
    guard method.isBiometric else {
      preferences.set(true, for: PreferenceKeys.appLockAsked(userId: userId))
      return false
    }
    return true
  }

  /// "Enable Face ID" in setup. Face ID is asked only now. On success the lock is on, as this
  /// person's choice; anything else (cancelled, failed, unavailable, not set up) leaves it off.
  /// Either way setup moves on and never asks again.
  public func acceptOffer() async -> DeviceOwnerOutcome {
    guard let userId, !isAuthenticating else { return .cancelled }
    preferences.set(true, for: PreferenceKeys.appLockAsked(userId: userId))
    guard method.isBiometric else { return .unavailable }
    isAuthenticating = true
    defer { isAuthenticating = false }
    let outcome = await authenticator.authenticate(reason: "Lock Nett with \(method.name)")
    if outcome == .success, self.userId == userId {
      save(AppLockSettings(isEnabled: true, delay: settings.delay))
    }
    return outcome
  }

  /// "Not now" in setup: off, as chosen. Never asked again (Settings has the switch).
  public func declineOffer() {
    guard let userId else { return }
    preferences.set(true, for: PreferenceKeys.appLockAsked(userId: userId))
    save(AppLockSettings(isEnabled: false, delay: settings.delay))
  }

  // MARK: Scene changes

  /// The scene went to the background: the delay starts now (the first time only, so a quick
  /// inactive/background flicker never restarts it).
  public func didEnterBackground() {
    if backgroundedAt == nil { backgroundedAt = now() }
  }

  /// The scene is active again. Returns true when the app is locked and should ask.
  @discardableResult
  public func didBecomeActive() -> Bool {
    if let away = backgroundedAt {
      backgroundedAt = nil
      if AppLockPolicy.requiresUnlock(settings: inForce, backgroundedAt: away, now: now()) {
        isLocked = true
      }
    }
    return isLocked && isResolved && !isAuthenticating
  }

  // MARK: Unlocking

  /// Asks once. Cancelling stays locked and quiet; a failure says so. Never before the gate has
  /// said who is signed in.
  public func unlock() async {
    guard isLocked, isResolved, !isAuthenticating else { return }
    isAuthenticating = true
    defer { isAuthenticating = false }
    switch await authenticator.authenticate(reason: "Unlock Nett") {
    case .success:
      isLocked = false
      message = nil
    case .cancelled:
      message = nil
    case .unavailable:
      // The passcode was removed while the lock was on: nothing can unlock it, so let the owner in
      // and turn the lock off rather than lock them out of their own data.
      isLocked = false
      save(AppLockSettings(isEnabled: false, delay: settings.delay))
      message = "The lock was turned off: this iPhone has no passcode."
    case .failed:
      message = "That didn't work. Try again."
    }
  }

  // MARK: Settings

  /// Turning the lock on or off asks first, so only the owner of the phone can change it. With no
  /// passcode it is off already and nothing can change it (turning it on says what to do first).
  public func setEnabled(_ enabled: Bool) async {
    guard !isAuthenticating, userId != nil else { return }
    if method == .unavailable {
      if enabled { message = Self.setPasscodeFirst }
      return
    }
    guard enabled != settings.isEnabled else { return }
    isAuthenticating = true
    defer { isAuthenticating = false }
    let reason = enabled ? "Turn on the lock for Nett" : "Turn off the lock for Nett"
    switch await authenticator.authenticate(reason: reason) {
    case .success:
      save(AppLockSettings(isEnabled: enabled, delay: settings.delay))
      message = nil
    case .cancelled:
      message = nil
    case .unavailable:
      message = Self.setPasscodeFirst
    case .failed:
      message = "That didn't work, so nothing changed."
    }
  }

  public func setDelay(_ delay: AppLockDelay) {
    guard userId != nil, delay != settings.delay else { return }
    save(AppLockSettings(isEnabled: settings.isEnabled, delay: delay))
  }

  /// The signed-in person's choice, written as theirs.
  private func save(_ new: AppLockSettings) {
    guard let userId else { return }
    settings = new
    preferences.set(new, for: PreferenceKeys.appLock(userId: userId))
  }
}
