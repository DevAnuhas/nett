import Foundation

/// What the Save to nett intent did, in the words of its result dialog (§5). Never ledger data.
public enum SaveToNettOutcome: Sendable, Equatable {
  case result(SaveTextResult)
  /// The Keychain could not be read (an iPhone not unlocked since it restarted): nothing was sent.
  case keychainLocked

  public var message: String {
    switch self {
    case .result(let result): result.message
    case .keychainLocked: "Unlock this iPhone once, then nett can save texts again. Nothing was sent."
    }
  }

  public var isSuccess: Bool {
    if case .result(let result) = self { return result.isSuccess }
    return false
  }
}

/// The intent's work, outside the intent so it is testable: the filter first (a one-time code is
/// never sent, connected or not), then the device token from the Keychain, then ingest.
public struct SaveToNettRunner: Sendable {
  private let gate: IngestGate
  private let deviceStore: DeviceTokenStore

  public init(gate: IngestGate, deviceStore: DeviceTokenStore) {
    self.gate = gate
    self.deviceStore = deviceStore
  }

  /// The app's configuration from its Info.plist; nil when it is incomplete (a build without
  /// the configuration cannot send anywhere).
  public static func live(bundle: Bundle = .main) -> SaveToNettRunner? {
    guard let config = try? NettConfig.fromBundle(bundle) else { return nil }
    return SaveToNettRunner(
      gate: IngestGate(
        client: IngestClient(url: config.ingestURL, transport: URLSessionTransport(timeouts: .short))),
      deviceStore: DeviceTokenStore.system(accessGroup: config.keychainGroup))
  }

  public func run(message: String, sender: String?) async -> SaveToNettOutcome {
    let token: String?
    var keychainFailed = false
    do {
      token = try deviceStore.load()?.token
    } catch {
      token = nil
      keychainFailed = true
    }
    // The gate filters before it looks at the token, so an unreadable Keychain only matters for
    // a text that would have been sent.
    let result = await gate.save(text: message, sender: sender, token: token)
    if keychainFailed, result == .notConnected { return .keychainLocked }
    return .result(result)
  }
}
