import Foundation
import Observation

/// Creates (or reuses) this install's ingest device after a sign-in, as §5 says, unless the owner
/// stopped text capture here or the account is the demo (which refuses devices). The registrar
/// itself makes sure there is never a second device per install.
public struct TextCaptureSetup: Sendable {
  private let registrar: DeviceRegistrar
  private let preferences: Preferences
  private let deviceName: String

  public init(registrar: DeviceRegistrar, preferences: Preferences, deviceName: String) {
    self.registrar = registrar
    self.preferences = preferences
    self.deviceName = deviceName
  }

  public func isStopped(userId: String) -> Bool {
    preferences.value(PreferenceKeys.captureStopped(userId: userId)) ?? false
  }

  /// The device, or nil when capture is off here, in the demo, or the server could not be reached
  /// (the next launch tries again).
  @discardableResult
  public func ensureIfWanted(userId: String, isDemo: Bool) async -> StoredDevice? {
    guard !isDemo else { return nil }
    do {
      let request = try await registrar.captureRequest(for: userId, intent: .automatic { !isStopped(userId: userId) })
      return try await registrar.ensureDevice(userId: userId, name: deviceName, request: request)
    } catch {
      return nil
    }
  }

  /// "Start saving texts": capture is wanted again; errors are the caller's to show.
  public func start(userId: String) async throws -> StoredDevice {
    let request = try await registrar.captureRequest(for: userId, intent: .start {
      preferences.remove(PreferenceKeys.captureStopped(userId: userId))
    })
    return try await registrar.ensureDevice(userId: userId, name: deviceName, request: request)
  }

  func waitForRegistration(for session: SessionIdentity) async {
    await registrar.waitForRegistration(for: session)
  }

  func token(in store: DeviceTokenStore, userId: String) async throws -> String? {
    let request = try await registrar.captureRequest(for: userId, intent: .read)
    return try await registrar.withCurrentCapture(request) {
      let device = try store.load()
      return device?.userId == userId ? device?.token : nil
    }
  }

  func stop(
    deviceId: String, userId: String, revoke: @Sendable () async throws -> Void
  ) async throws -> Bool {
    try await registrar.stopDevice(userId: userId, deviceId: deviceId, revoke: revoke) {
      preferences.set(true, for: PreferenceKeys.captureStopped(userId: userId))
    }
  }
}

/// Settings → Text capture (§5): this iPhone's device row, Test it, Stop saving texts, and the
/// automation guide.
@MainActor
@Observable
public final class TextCaptureModel {
  public enum Status: Equatable, Sendable {
    case loading
    /// The device row, as the server lists it.
    case connected(DeviceView)
    /// No device here: never set up, stopped, or revoked elsewhere.
    case off(stoppedHere: Bool)
    /// The demo refuses devices.
    case demo
    case failed(String)
  }

  public enum TestState: Equatable, Sendable {
    case idle
    case testing
    case passed(at: Date)
    case failed(String)
  }

  public private(set) var status: Status = .loading
  public private(set) var bankSMSHealth: BankSMSCapture?
  public private(set) var bankSMSRefreshFailed = false
  public private(set) var test: TestState = .idle
  public private(set) var isStarting = false
  public private(set) var isStopping = false
  public private(set) var actionError: String?
  /// Bumped after each successful write or test (the view's success haptic).
  public private(set) var successes = 0

  private let api: any NettAPI
  private let setup: TextCaptureSetup
  private let deviceStore: DeviceTokenStore
  private let gate: IngestGate
  private let userId: String
  private let isDemo: Bool
  private let now: @Sendable () -> Date
  private let sessions: SessionManager?
  private var healthRead = 0

  public init(
    api: any NettAPI, setup: TextCaptureSetup, deviceStore: DeviceTokenStore, gate: IngestGate,
    userId: String, isDemo: Bool, sessions: SessionManager? = nil, now: @escaping @Sendable () -> Date = { Date() }
  ) {
    self.api = api
    self.setup = setup
    self.deviceStore = deviceStore
    self.gate = gate
    self.userId = userId
    self.isDemo = isDemo
    self.sessions = sessions
    self.now = now
  }

  /// Proposed (UX audit, 9 Dec 2026: "Its token can only send texts" spoke of a token no one sees).
  public static let intro = "This iPhone sends each bank alert to Nett the moment it arrives. It can only send texts to Nett: it can never read your ledger."
  /// A Bank SMS date that hasn't happened yet ("Last bank alert: Not yet"; it was a dash). Proposed.
  public static let notYet = "Not yet"

  /// When a Bank SMS event happened, in words ("today, 9:15 AM"), or "Not yet".
  public static func healthDate(_ date: Date?, dates: SettingsDates) -> String {
    date.map { dates.dayAndTime($0) } ?? notYet
  }
  public static let stopTitle = "Stop saving texts?"
  public static let stopMessage =
    "This iPhone stops sending bank texts to Nett at once. Texts already saved stay. You can start again here."

  public var isConnected: Bool {
    if case .connected = status { return true }
    return false
  }

  /// "On" / "Off" for the Settings row.
  public var summary: String { isConnected ? "On" : "Off" }

  /// Reads the stored device and finds it on the server.
  public func load() async {
    if isDemo {
      status = .demo
      return
    }
    async let health: Void = loadBankSMSHealth()
    await loadDevice()
    await health
  }

  private func loadBankSMSHealth(expectedSession: SessionIdentity? = nil) async {
    healthRead += 1
    let read = healthRead
    let scope = await sessions?.activeLocalSession(userId: userId)
    guard sessions == nil || scope != nil, expectedSession == nil || expectedSession == scope else { return }
    let health: BankSMSCapture?
    do {
      health = try await SessionIdentity.$required.withValue(scope) { try await api.bankSMSCapture() }
    } catch is CancellationError {
      return
    } catch {
      health = nil
    }
    if let sessions, let scope, await sessions.activeLocalSession(userId: userId) != scope { return }
    guard healthRead == read, !Task.isCancelled else { return }
    // The existing device controls also work against a server predating Capture health.
    bankSMSRefreshFailed = health == nil && bankSMSHealth != nil
    if let health { bankSMSHealth = health }
  }

  private func loadDevice() async {
    let stored: StoredDevice?
    do {
      stored = try deviceStore.load()
    } catch {
      status = .failed("Nett could not read this iPhone's connection. Unlock the iPhone and try again.")
      return
    }
    guard let stored, stored.userId == userId else {
      status = .off(stoppedHere: setup.isStopped(userId: userId))
      return
    }
    do {
      let devices = try await api.devices()
      if let device = devices.first(where: { $0.id.lowercased() == stored.deviceId.lowercased() }),
        device.revokedAt == nil
      {
        status = .connected(device)
      } else {
        status = .off(stoppedHere: setup.isStopped(userId: userId))
      }
    } catch {
      // A cancelled load (the screen went away) leaves things as they were.
      if let message = APIError.userMessage(for: error) { status = .failed(message) }
    }
  }

  /// "Start saving texts" (the device is made, or the existing one reused).
  public func start() async {
    guard !isStarting, !isDemo else { return }
    isStarting = true
    defer { isStarting = false }
    actionError = nil
    do {
      _ = try await setup.start(userId: userId)
      successes += 1
      await load()
    } catch {
      actionError = APIError.userMessage(for: error)
    }
  }

  /// "Test it": the test alert through the same path as a real text; ingest marks the device
  /// heard and stores nothing.
  public func runTest() async {
    guard test != .testing else { return }
    test = .testing
    let token: String?
    do {
      token = try await setup.token(in: deviceStore, userId: userId)
    } catch is CancellationError {
      test = .idle
      return
    } catch {
      test = .failed(SaveToNettOutcome.keychainLocked.message)
      return
    }
    let result = await gate.testAlert(token: token)
    switch result {
    case .sent(.test), .sent(.accepted), .sent(.duplicate):
      test = .passed(at: now())
      successes += 1
      await load()
    case .sent(.disconnected):
      test = .failed(result.message)
      await load()
    default:
      test = .failed(result.message)
    }
  }

  /// "Connected · just now".
  public func testLine(at date: Date) -> String? {
    guard case .passed(let at) = test else { return nil }
    return "Connected · \(SettingsDates(now: date).relative(at))"
  }

  /// "Stop saving texts", after the confirmation. True when it stopped.
  @discardableResult
  public func stop() async -> Bool {
    guard !isStopping, case .connected(let device) = status else { return false }
    let owner: SessionIdentity?
    do {
      isStopping = true
      defer { isStopping = false }
      actionError = nil
      let active = await sessions?.activeLocalSession(userId: userId)
      owner = SessionIdentity.required ?? active
      guard sessions == nil || (active != nil && active == owner) else { return false }
      let stopped = try await SessionIdentity.$required.withValue(owner) {
        try await setup.stop(deviceId: device.id, userId: userId) { [api] in
          do {
            try await api.revokeDevice(id: device.id)
          } catch APIError.notFound {
            // Already revoked. Local cleanup still belongs to the initiating sign-in.
          }
        }
      }
      guard stopped else { return false }
      if let sessions, await sessions.activeLocalSession(userId: userId) != owner { return false }
      status = .off(stoppedHere: true)
      test = .idle
      successes += 1
      if let row = bankSMSHealth?.devices.firstIndex(where: { $0.id.lowercased() == device.id.lowercased() }) {
        bankSMSHealth?.devices[row].status = .revoked
      }
    } catch {
      actionError = APIError.userMessage(for: error)
      return false
    }
    // Refresh without holding the Stop state. A replacement can be started and stopped meanwhile.
    await loadBankSMSHealth(expectedSession: owner)
    return true
  }

  // MARK: Words for the device row

  public static func lastHeard(_ device: DeviceView, dates: SettingsDates) -> String {
    device.lastUsedAt.map { "Last heard \(dates.dayAndTime($0))" } ?? "No texts yet"
  }

  public static func textsSaved(_ device: DeviceView) -> String {
    device.smsCount == 1 ? "1 text saved" : "\(device.smsCount.formatted(.number.locale(Locale(identifier: "en_US")))) texts saved"
  }
}
