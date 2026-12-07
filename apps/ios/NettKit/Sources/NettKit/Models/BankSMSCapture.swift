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

  public init(
    id: String, name: String, status: CaptureDeviceStatus, lastCaptureAt: Date? = nil,
    lastTestAt: Date? = nil, unrecognisedCount: Int = 0
  ) {
    self.id = id
    self.name = name
    self.status = status
    self.lastCaptureAt = lastCaptureAt
    self.lastTestAt = lastTestAt
    self.unrecognisedCount = unrecognisedCount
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
