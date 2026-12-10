import Foundation
import Observation

/// Whether nett may show notifications on this iPhone (`UNAuthorizationStatus`, reduced).
public enum PushPermission: Sendable, Equatable {
  case notDetermined
  case denied
  /// Authorized, provisional or ephemeral: notifications can arrive.
  case allowed
}

/// `UNUserNotificationCenter` in the app; tests pass a fake.
public protocol PushPermissionProviding: Sendable {
  func current() async -> PushPermission
  /// Asks once (the system shows its prompt only the first time).
  func request() async -> PushPermission
}

/// APNs tokens to the app API (§8): `POST /v1/push-tokens` on a token, `DELETE` on sign-out.
public struct PushRegistrar: Sendable {
  private let api: any NettAPI
  private let preferences: Preferences
  private let environment: PushEnvironment
  private let sessions: SessionManager?
  private let operations = Operations()

  /// The ready-state task and APNs callback must finish pending cleanup before either registers.
  private actor Operations {
    private var tail: (id: UUID, task: Task<Bool, Never>)?

    func run(_ operation: @escaping @Sendable () async -> Bool) async -> Bool {
      let previous = tail?.task
      let id = UUID()
      let task = Task {
        _ = await previous?.value
        return await operation()
      }
      tail = (id, task)
      defer { if tail?.id == id { tail = nil } }
      return await task.value
    }
  }

  public init(
    api: any NettAPI, preferences: Preferences, environment: PushEnvironment, sessions: SessionManager? = nil
  ) {
    self.api = api
    self.preferences = preferences
    self.environment = environment
    self.sessions = sessions
  }

  /// The APNs token as the API wants it: lower-case hex.
  public static func hex(_ token: Data) -> String {
    token.map { byte in
      let digits = String(byte, radix: 16)
      return byte < 16 ? "0" + digits : digits
    }.joined()
  }

  /// Registers this phone's token (every launch: the server upserts and the token may change).
  /// A removal sign-out left unfinished is tried first, so it can never delete this registration.
  /// A token the server refuses (the demo, a malformed one) is not remembered.
  @discardableResult
  public func register(deviceToken: Data, deviceId: String?) async -> Bool {
    let scope = await owningSession()
    return await operations.run {
      await SessionIdentity.$required.withValue(scope) { await registerBound(deviceToken, deviceId, scope: scope) }
    }
  }

  private func registerBound(_ deviceToken: Data, _ deviceId: String?, scope: SessionIdentity?) async -> Bool {
    let token = Self.hex(deviceToken)
    _ = await removePending(scope: scope)
    guard await withLocalSession(scope, { true }) == true else { return false }
    do {
      try await api.registerPushToken(PushTokenInput(token: token, environment: environment, deviceId: deviceId))
      guard let previous = await withLocalSession(scope, {
        let previous = preferences.value(PreferenceKeys.registeredPushToken)
        preferences.set(token, for: PreferenceKeys.registeredPushToken)
        if preferences.value(PreferenceKeys.pendingPushRemoval) == token {
          preferences.remove(PreferenceKeys.pendingPushRemoval)
        }
        return previous
      }) else {
        // Pending sign-out may still have access to its own server row, before logout.
        if let sessions, await sessions.identity == scope { try? await api.unregisterPushToken(token) }
        return false
      }
      if let previous, previous != token {
        // APNs rotated the token: the old one is dead weight on the server.
        try? await api.unregisterPushToken(previous)
      }
      return true
    } catch {
      return false
    }
  }

  /// Retries a removal sign-out could not finish (at launch, signed in).
  @discardableResult
  public func removePending() async -> Bool {
    let scope = await owningSession()
    return await operations.run {
      await SessionIdentity.$required.withValue(scope) { await removePending(scope: scope) }
    }
  }

  private func owningSession() async -> SessionIdentity? {
    if let expected = SessionIdentity.required { return expected }
    return await sessions?.identity
  }

  private func withLocalSession<T: Sendable>(_ scope: SessionIdentity?, _ work: @Sendable () -> T) async -> T? {
    guard let sessions else { return work() }
    guard let scope else { return nil }
    return await sessions.withActiveLocalSession(scope, work)
  }

  private func removePending(scope: SessionIdentity?) async -> Bool {
    guard let token = await withLocalSession(scope, { preferences.value(PreferenceKeys.pendingPushRemoval) }),
      await Self.remove(token, api: api, prior: true)
    else { return false }
    return await withLocalSession(scope) {
      if preferences.value(PreferenceKeys.pendingPushRemoval) == token {
        preferences.remove(PreferenceKeys.pendingPushRemoval)
      }
      return true
    } ?? false
  }

  /// Sign-out: removes the remembered token from the server, best effort. True when there was none
  /// or it was removed (or already gone). A failed removal is kept for a retry: dropping it would
  /// leave the last person's alerts arriving on this iPhone once push is on.
  @discardableResult
  public static func unregister(api: any NettAPI, preferences: Preferences) async -> Bool {
    _ = takeTokenForRemoval(preferences: preferences)
    return await removePending(api: api, preferences: preferences)
  }

  static func takeTokenForRemoval(preferences: Preferences) -> String? {
    if let token = preferences.value(PreferenceKeys.registeredPushToken) {
      preferences.set(token, for: PreferenceKeys.pendingPushRemoval)
      preferences.remove(PreferenceKeys.registeredPushToken)
    }
    return preferences.value(PreferenceKeys.pendingPushRemoval)
  }

  @discardableResult
  static func removePending(api: any NettAPI, preferences: Preferences) async -> Bool {
    let token = preferences.value(PreferenceKeys.pendingPushRemoval)
    let removed = await remove(token, api: api)
    if removed, preferences.value(PreferenceKeys.pendingPushRemoval) == token {
      preferences.remove(PreferenceKeys.pendingPushRemoval)
    }
    return removed
  }

  static func remove(_ token: String?, api: any NettAPI, prior: Bool = false) async -> Bool {
    guard let token else { return true }
    do {
      try await api.unregisterPushToken(token, prior: prior)
    } catch APIError.notFound {
      // Already gone.
    } catch {
      return false
    }
    return true
  }
}

/// Settings → Notifications: permission (asked only from here, never at launch, §8) and the
/// threshold for instant alerts (`profiles.push_threshold_major`, the web's field).
@MainActor
@Observable
public final class NotificationsModel {
  public private(set) var permission: PushPermission?
  public private(set) var isRequesting = false
  public var thresholdText: String
  public private(set) var savedThreshold: Int
  public private(set) var isSaving = false
  public private(set) var message: String?
  /// Bumped after each successful save (the view's success haptic).
  public private(set) var saves = 0
  public let currency: String

  private let api: any NettAPI
  private let permissions: any PushPermissionProviding
  private let registerForRemote: @MainActor () -> Void

  public init(
    profile: ProfileView, api: any NettAPI, permissions: any PushPermissionProviding,
    registerForRemote: @escaping @MainActor () -> Void
  ) {
    self.api = api
    self.permissions = permissions
    self.registerForRemote = registerForRemote
    savedThreshold = profile.pushThresholdMajor
    thresholdText = Self.groupedThreshold(profile.pushThresholdMajor)
    currency = profile.baseCurrency
  }

  public static let thresholdLabel = "Alert me at once from"
  public static let thresholdHint = "Smaller questions wait for the evening digest."
  /// Whatever the base currency (UX audit, 9 Dec 2026: it said "rupees" to everyone). Proposed.
  public static let invalidThreshold = "The alert threshold is a whole number, like 10,000."
  public static let maxThreshold = 100_000_000
  /// The field's placeholder: the default threshold (D4: Rs 10,000), grouped as the field shows it.
  public static let thresholdPrompt = groupedThreshold(10_000)

  /// A threshold as the field shows it: whole units, grouped ("10,000"; it showed "10000").
  nonisolated public static func groupedThreshold(_ value: Int) -> String {
    MoneyFormatter.grouped(UInt64(max(value, 0)))
  }

  /// The web's explanations, per state.
  public var explanation: String {
    switch permission {
    case nil: "Checking this iPhone."
    case .notDetermined?, .allowed?:
      "Large amounts and anything that does not add up reach you at once. Everything else waits for the evening digest."
    case .denied?: "Notifications are off for Nett in the iPhone's Settings. Turn them on there, then come back."
    }
  }

  public func refresh() async {
    permission = await permissions.current()
    if permission == .allowed { registerForRemote() }
  }

  /// "Allow notifications": the system prompt, then the APNs token.
  public func allow() async {
    guard !isRequesting else { return }
    isRequesting = true
    defer { isRequesting = false }
    permission = await permissions.request()
    if permission == .allowed { registerForRemote() }
  }

  /// Whole major units, commas allowed (the web's `wholeNumber`), 0 to 100,000,000.
  public static func parseThreshold(_ text: String) -> Int? {
    let digits = text.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: ",", with: "")
    guard !digits.isEmpty, digits.allSatisfy(\.isASCII), digits.allSatisfy(\.isNumber),
      let value = Int(digits), (0...maxThreshold).contains(value)
    else { return nil }
    return value
  }

  public var hasChanges: Bool { Self.parseThreshold(thresholdText) != savedThreshold }

  /// "Save threshold".
  public func saveThreshold() async -> ProfileView? {
    guard !isSaving else { return nil }
    guard let value = Self.parseThreshold(thresholdText) else {
      message = Self.invalidThreshold
      return nil
    }
    isSaving = true
    defer { isSaving = false }
    message = nil
    do {
      let profile = try await api.updateMe(ProfilePatch(pushThresholdMajor: value))
      savedThreshold = profile.pushThresholdMajor
      thresholdText = Self.groupedThreshold(profile.pushThresholdMajor)
      saves += 1
      return profile
    } catch {
      message = APIError.userMessage(for: error)
      return nil
    }
  }
}
