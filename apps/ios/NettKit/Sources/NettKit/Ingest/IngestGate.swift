import Foundation

/// What "Save to nett" did with one text.
public enum SaveTextResult: Sendable, Equatable {
  /// The filter stopped a one-time code: no request was made.
  case oneTimeCode
  /// The filter stopped a text that is not a bank alert: no request was made.
  case notBankAlert
  /// No device token on this iPhone: text capture was never set up (or was stopped).
  case notConnected
  /// The text went to ingest; this is what it answered.
  case sent(IngestOutcome)

  public var isSuccess: Bool {
    if case .sent(let outcome) = self { return outcome.isSuccess }
    return false
  }

  /// The intent's result dialog (§5). No notification, no ledger data.
  public var message: String {
    switch self {
    case .oneTimeCode: "One-time code, nothing sent"
    case .notBankAlert: "Not a bank alert, nothing sent"
    case .notConnected: "Text capture is off on this iPhone. Open nett to turn it on."
    case .sent(let outcome): outcome.message
    }
  }
}

/// The filter in front of the ingest client: anything but `.send` never makes a request
/// (docs/ios/ARCHITECTURE.md §5). The Save to nett intent and "Test it" both go through here.
public struct IngestGate: Sendable {
  private let client: IngestClient
  private let now: @Sendable () -> Date

  public init(client: IngestClient, now: @escaping @Sendable () -> Date = { Date() }) {
    self.client = client
    self.now = now
  }

  /// Filters, then sends with `received_at` = now. The filter runs first, so a one-time code is
  /// never sent whether or not this iPhone is connected.
  public func save(text: String, sender: String?, token: String?) async -> SaveTextResult {
    switch SMSFilter.decide(text) {
    case .stopOTP: return .oneTimeCode
    case .stopNotAlert: return .notBankAlert
    case .send: break
    }
    guard let token, !token.isEmpty else { return .notConnected }
    return .sent(await client.send(text: text, sender: sender, receivedAt: now(), token: token))
  }

  /// "Test it": the same path with the Shortcut's test alert; ingest answers `test`, marks the
  /// device heard and stores nothing.
  public func testAlert(token: String?) async -> SaveTextResult {
    await save(text: SMSPatterns.testAlert, sender: nil, token: token)
  }
}
