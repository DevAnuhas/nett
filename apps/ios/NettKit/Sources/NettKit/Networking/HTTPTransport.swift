import Foundation

/// Sends one HTTP request and returns the body and the response, whatever the status code.
/// Every network call in NettKit goes through this seam: GoTrue, ingest and the app API. Status
/// codes are the caller's business; the transport throws only when no HTTP response arrived,
/// always as a `TransportError`.
public protocol HTTPTransport: Sendable {
  func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse)
}

/// Why no HTTP response arrived. Callers map these to their own plain-words errors.
public enum TransportError: Error, Equatable, Sendable {
  /// No connection: offline, airplane mode, DNS or TLS could not even start.
  case offline
  /// The server did not answer in time.
  case timedOut
  /// The caller cancelled the request (a view went away, a task was cancelled).
  case cancelled
  /// Something answered that was not HTTP (should never happen with URLSession over https).
  case notHTTP
  /// Any other URL loading failure, with its `URLError` code for diagnostics (never a URL or body).
  case failed(code: Int)

  /// Classifies a thrown error. `URLError` codes are grouped as people experience them.
  public static func from(_ error: any Error) -> TransportError {
    if let transport = error as? TransportError { return transport }
    if error is CancellationError { return .cancelled }
    guard let urlError = error as? URLError else { return .failed(code: URLError.unknown.rawValue) }
    switch urlError.code {
    case .notConnectedToInternet, .networkConnectionLost, .cannotFindHost, .cannotConnectToHost,
      .dnsLookupFailed, .internationalRoamingOff, .dataNotAllowed, .callIsActive,
      .secureConnectionFailed:
      return .offline
    case .timedOut:
      return .timedOut
    case .cancelled:
      return .cancelled
    default:
      return .failed(code: urlError.code.rawValue)
    }
  }

  /// True when trying again later, on a better connection, may work.
  public var isConnectivity: Bool {
    switch self {
    case .offline, .timedOut: true
    case .cancelled, .notHTTP, .failed: false
    }
  }
}
