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

/// The choice in Settings (D2: a user choice). On by default (the owner's call, 4 Dec 2026): a new
/// install with nothing stored starts locked; a stored choice always wins.
public struct AppLockSettings: Codable, Equatable, Sendable {
  public var isEnabled: Bool
  public var delay: AppLockDelay

  public init(isEnabled: Bool, delay: AppLockDelay = .default) {
    self.isEnabled = isEnabled
    self.delay = delay
  }

  public static let `default` = AppLockSettings(isEnabled: true, delay: .default)
}

/// When to ask. Pure, so every rule is a test.
public enum AppLockPolicy {
  /// The settings in force: the stored choice, or the default when nothing is stored. An iPhone
  /// with no passcode has nothing to unlock with, so there the lock is off whatever the choice
  /// (never a lock nobody can open). Nothing is written: once a passcode is set, the choice (or the
  /// default) applies again.
  public static func effective(stored: AppLockSettings?, method: DeviceOwnerMethod) -> AppLockSettings {
    let chosen = stored ?? .default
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

/// The lock as the shell sees it: whether the app is locked, when to ask, and the Settings
/// choice. The app reports scene changes; the clock is injected.
@MainActor
@Observable
public final class AppLockModel {
  /// The choice as stored (or the default). What is in force is `isEnabled`: off on an iPhone with
  /// no passcode.
  public private(set) var settings: AppLockSettings
  public private(set) var isLocked: Bool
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
    let stored = preferences.value(PreferenceKeys.appLock)
    settings = stored ?? .default
    // A lock that is on asks at launch; with no passcode it is off (nothing could open it).
    let inForce = AppLockPolicy.effective(stored: stored, method: authenticator.method())
    isLocked = AppLockPolicy.requiresUnlock(settings: inForce, backgroundedAt: nil, now: now())
  }

  public var method: DeviceOwnerMethod { authenticator.method() }

  /// Whether the lock is on right now: the choice, unless this iPhone has no passcode.
  public var isEnabled: Bool { inForce.isEnabled }

  /// The Settings footer under the lock rows when there is no message: what the lock does, or why
  /// it is off.
  public var explanation: String {
    method == .unavailable
      ? Self.noPasscodeExplanation
      : "The lock asks for \(method.name) when nett opens and when you come back to it."
  }

  static let noPasscodeExplanation =
    "This iPhone has no passcode, so nett can't lock. Set a passcode in the iPhone's Settings to use the lock."
  static let setPasscodeFirst = "Set a passcode in the iPhone's Settings first."

  private var inForce: AppLockSettings { AppLockPolicy.effective(stored: settings, method: method) }

  /// "Unlock with Face ID", "Unlock with passcode".
  public var unlockLabel: String { "Unlock with \(method.name)" }

  public func showsPrivacyCover(isActive: Bool) -> Bool {
    AppLockPolicy.showsPrivacyCover(settings: inForce, isActive: isActive, isLocked: isLocked)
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
    return isLocked && !isAuthenticating
  }

  // MARK: Unlocking

  /// Asks once. Cancelling stays locked and quiet; a failure says so.
  public func unlock() async {
    guard isLocked, !isAuthenticating else { return }
    isAuthenticating = true
    defer { isAuthenticating = false }
    switch await authenticator.authenticate(reason: "Unlock nett") {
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
    guard !isAuthenticating else { return }
    if method == .unavailable {
      if enabled { message = Self.setPasscodeFirst }
      return
    }
    guard enabled != settings.isEnabled else { return }
    isAuthenticating = true
    defer { isAuthenticating = false }
    let reason = enabled ? "Turn on the lock for nett" : "Turn off the lock for nett"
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
    guard delay != settings.delay else { return }
    save(AppLockSettings(isEnabled: settings.isEnabled, delay: delay))
  }

  private func save(_ new: AppLockSettings) {
    settings = new
    preferences.set(new, for: PreferenceKeys.appLock)
  }
}
