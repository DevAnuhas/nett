import Foundation

/// What ingest answered (docs/ARCHITECTURE.md §8.2, docs/ios/ARCHITECTURE.md §5). The response
/// never carries ledger data, and neither does this.
public enum IngestOutcome: Sendable, Equatable {
  /// 202 accepted: stored for nett to read.
  case accepted
  /// 200 duplicate: the same alert arrived before.
  case duplicate
  /// 202 dropped: the server's own checks kept nothing (an OTP, or no bank of yours reads it).
  case dropped
  /// 202 test: the test alert; the device is marked heard, nothing stored.
  case test
  /// 401: the device token was revoked or is unknown.
  case disconnected
  /// 429, with the seconds the server asked to wait.
  case rateLimited(retryAfter: Int?)
  /// 413: the body is over 4 KB.
  case tooLong
  /// 400: a field the server refused (text over 1,000 characters, a clock far off).
  case rejected
  /// 403: this account may not save texts (the demo).
  case notAllowed
  /// 503: ingest is paused.
  case unavailable
  /// Any other status.
  case failed(status: Int)
  case offline
  case cancelled

  /// The server took the text (whatever it then kept): nothing to retry.
  public var isSuccess: Bool {
    switch self {
    case .accepted, .duplicate, .dropped, .test: true
    default: false
    }
  }

  /// Words for the intent's result dialog and the Settings screen. Never ledger data.
  public var message: String {
    switch self {
    case .accepted: "Saved to Nett"
    case .duplicate: "Already saved to Nett"
    case .dropped: "Nett did not keep this text"
    case .test: "Connected"
    case .disconnected: "This iPhone is no longer connected. Open Nett to reconnect."
    case .rateLimited: "Too many texts at once, try later"
    case .tooLong: "This text is too long for Nett"
    case .rejected: "Nett could not take this text. Check the iPhone's date and time."
    case .notAllowed: "This account cannot save texts"
    case .unavailable: "Nett is not taking texts right now. Try later."
    case .failed: "Nett could not save this text. Try later."
    case .offline: "No connection. The text was not sent."
    case .cancelled: "Not sent"
    }
  }
}

/// `POST <NettIngestURL>` with the device token (write-only: it can only send texts):
/// `{ text, sender?, received_at }`, `received_at` in ISO 8601 with the phone's UTC offset.
public struct IngestClient: Sendable {
  public let url: URL
  private let transport: any HTTPTransport
  private let timeZone: TimeZone

  public init(url: URL, transport: any HTTPTransport, timeZone: TimeZone = .current) {
    self.url = url
    self.transport = transport
    self.timeZone = timeZone
  }

  /// Sends the text as it arrived (the server cleans it). A blank sender is left out.
  public func send(text: String, sender: String?, receivedAt: Date, token: String) async -> IngestOutcome {
    let body = IngestBody(
      text: text, sender: Self.usableSender(sender),
      receivedAt: Self.receivedAt(receivedAt, timeZone: timeZone))
    var request = URLRequest(url: url)
    request.httpMethod = "POST"
    request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    do {
      request.httpBody = try HTTPRequestBuilder.jsonEncoder().encode(body)
    } catch {
      return .failed(status: 0)
    }
    let data: Data
    let response: HTTPURLResponse
    do {
      (data, response) = try await transport.send(request)
    } catch {
      switch TransportError.from(error) {
      case .cancelled: return .cancelled
      case .offline, .timedOut, .notHTTP, .failed: return .offline
      }
    }
    return Self.outcome(status: response.statusCode, body: data, retryAfter: HTTPRequestBuilder.retryAfter(response))
  }

  /// The table of §8.2. A 2xx with a status we do not know yet counts as accepted.
  static func outcome(status: Int, body: Data, retryAfter: Int?) -> IngestOutcome {
    switch status {
    case 200..<300:
      let object = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any]
      switch object?["status"] as? String {
      case "duplicate": return .duplicate
      case "dropped": return .dropped
      case "test": return .test
      default: return .accepted
      }
    case 400: return .rejected
    case 401: return .disconnected
    case 403: return .notAllowed
    case 413: return .tooLong
    case 429: return .rateLimited(retryAfter: retryAfter)
    case 503: return .unavailable
    default: return .failed(status: status)
    }
  }

  /// A sender worth sending: trimmed, and nil when blank (the server treats both the same).
  static func usableSender(_ sender: String?) -> String? {
    guard let trimmed = sender?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty
    else { return nil }
    return trimmed
  }

  /// `2026-12-04T09:15:02+05:30`: whole seconds, the zone's offset at that instant (never `Z`).
  public static func receivedAt(_ date: Date, timeZone: TimeZone) -> String {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = timeZone
    let c = calendar.dateComponents([.year, .month, .day, .hour, .minute, .second], from: date)
    let offsetMinutes = timeZone.secondsFromGMT(for: date) / 60
    let sign = offsetMinutes < 0 ? "-" : "+"
    let hours = abs(offsetMinutes) / 60
    let minutes = abs(offsetMinutes) % 60
    func pad(_ value: Int?, _ width: Int = 2) -> String {
      let digits = String(value ?? 0)
      return String(repeating: "0", count: max(0, width - digits.count)) + digits
    }
    return "\(pad(c.year, 4))-\(pad(c.month))-\(pad(c.day))T\(pad(c.hour)):\(pad(c.minute)):\(pad(c.second))"
      + "\(sign)\(pad(hours)):\(pad(minutes))"
  }
}

private struct IngestBody: Encodable {
  let text: String
  let sender: String?
  let receivedAt: String

  enum CodingKeys: String, CodingKey {
    case text, sender
    case receivedAt = "received_at"
  }
}
