import Foundation
import Observation

/// How long nett may stay in the background before it asks for Face ID again. The choices and
/// the default (1 minute) are PROPOSED (docs/ios/notes/shell-proposed.md).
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

/// The owner's choice in Settings (D2: a user choice). Off by default: PROPOSED.
public struct AppLockSettings: Codable, Equatable, Sendable {
  public var isEnabled: Bool
  public var delay: AppLockDelay

  public init(isEnabled: Bool = false, delay: AppLockDelay = .default) {
    self.isEnabled = isEnabled
    self.delay = delay
  }

  public static let `default` = AppLockSettings()
}

/// When to ask. Pure, so every rule is a test.
public enum AppLockPolicy {
  /// At launch (`backgroundedAt` nil) a lock that is on always asks. On return it asks once the
  /// app was away for at least the delay. A clock that went backwards (the time was changed while
  /// nett was away) asks too: never trust a negative duration to skip the lock.
  public static func requiresUnlock(settings: AppLockSettings, backgroundedAt: Date?, now: Date) -> Bool {
    guard settings.isEnabled else { return false }
    guard let backgroundedAt else { return true }
    let away = now.timeIntervalSince(backgroundedAt)
    return away < 0 || away >= settings.delay.seconds
  }

  /// The privacy cover hides what is on screen in the app switcher, and while locked.
  public static func showsPrivacyCover(settings: AppLockSettings, isActive: Bool, isLocked: Bool) -> Bool {
    settings.isEnabled && (!isActive || isLocked)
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
    let stored = preferences.value(PreferenceKeys.appLock) ?? .default
    settings = stored
    // A lock that is on asks at launch.
    isLocked = AppLockPolicy.requiresUnlock(settings: stored, backgroundedAt: nil, now: now())
  }

  public var method: DeviceOwnerMethod { authenticator.method() }

  /// "Unlock with Face ID", "Unlock with passcode".
  public var unlockLabel: String { "Unlock with \(method.name)" }

  public func showsPrivacyCover(isActive: Bool) -> Bool {
    AppLockPolicy.showsPrivacyCover(settings: settings, isActive: isActive, isLocked: isLocked)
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
      if AppLockPolicy.requiresUnlock(settings: settings, backgroundedAt: away, now: now()) {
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

  /// Turning the lock on or off asks first, so only the owner of the phone can change it.
  public func setEnabled(_ enabled: Bool) async {
    guard enabled != settings.isEnabled, !isAuthenticating else { return }
    if enabled, method == .unavailable {
      message = "Set a passcode in the iPhone's Settings first."
      return
    }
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
      message = "Set a passcode in the iPhone's Settings first."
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
