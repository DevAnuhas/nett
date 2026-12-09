import Foundation

/// Owner-scoped health from `GET /v1/capture`. Includes no SMS body or device credentials.
public struct BankSMSCapture: Codable, Hashable, Sendable {
  public var devices: [CaptureDeviceHealth]
  public var lastCaptureAt: Date?
  public var lastTestAt: Date?

  public init(devices: [CaptureDeviceHealth], lastCaptureAt: Date? = nil, lastTestAt: Date? = nil) {
    self.devices = devices
    self.lastCaptureAt = lastCaptureAt
    self.lastTestAt = lastTestAt
  }
}

public struct CaptureDeviceHealth: Codable, Hashable, Sendable, Identifiable {
  public var id: String
  public var name: String
  public var status: CaptureDeviceStatus
  public var lastCaptureAt: Date?
  public var lastTestAt: Date?
  public var unrecognisedCount: Int
  /// A linked sender's security messages from this phone that Nett dropped, never stored: per
  /// phone, all time for now. 0 from a server from before it.
  public var securityDroppedCount: Int

  public init(
    id: String, name: String, status: CaptureDeviceStatus, lastCaptureAt: Date? = nil,
    lastTestAt: Date? = nil, unrecognisedCount: Int = 0, securityDroppedCount: Int = 0
  ) {
    self.id = id
    self.name = name
    self.status = status
    self.lastCaptureAt = lastCaptureAt
    self.lastTestAt = lastTestAt
    self.unrecognisedCount = unrecognisedCount
    self.securityDroppedCount = securityDroppedCount
  }

  private enum CodingKeys: String, CodingKey {
    case id, name, status, lastCaptureAt, lastTestAt, unrecognisedCount, securityDroppedCount
  }

  /// As the server sends it. `securityDroppedCount` came later (#122), so a server without it
  /// decodes as 0, not a failure. Encoding is synthesised: every field, the count included.
  public init(from decoder: any Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    id = try container.decode(String.self, forKey: .id)
    name = try container.decode(String.self, forKey: .name)
    status = try container.decode(CaptureDeviceStatus.self, forKey: .status)
    lastCaptureAt = try container.decodeIfPresent(Date.self, forKey: .lastCaptureAt)
    lastTestAt = try container.decodeIfPresent(Date.self, forKey: .lastTestAt)
    unrecognisedCount = try container.decode(Int.self, forKey: .unrecognisedCount)
    securityDroppedCount = try container.decodeIfPresent(Int.self, forKey: .securityDroppedCount) ?? 0
  }
}

public enum CaptureDeviceStatus: OpenStringEnum {
  case awaitingFirstCapture, received, revoked
  case unknown(String)

  public static let known: [Self] = [.awaitingFirstCapture, .received, .revoked]

  public var rawValue: String {
    switch self {
    case .awaitingFirstCapture: "awaiting_first_capture"
    case .received: "received"
    case .revoked: "revoked"
    case .unknown(let raw): raw
    }
  }

  public var label: String {
    switch self {
    case .awaitingFirstCapture: "Waiting for the first bank alert"
    case .received: "Bank alert received"
    case .revoked: "Disconnected"
    case .unknown: "Status unavailable"
    }
  }
}
