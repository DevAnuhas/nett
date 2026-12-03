import Foundation

/// The live transport: an ephemeral `URLSession` that keeps nothing between requests. No cookies
/// (auth is a bearer token, never a cookie), no URL cache (responses carry ledger data and
/// tokens), no credential storage. Every failure without an HTTP response is a `TransportError`.
public final class URLSessionTransport: HTTPTransport {
  private let session: URLSession

  /// Seconds to wait for the next bytes of a response, and for a whole request.
  public struct Timeouts: Sendable, Equatable {
    public var request: TimeInterval
    public var resource: TimeInterval

    public init(request: TimeInterval, resource: TimeInterval) {
      self.request = request
      self.resource = resource
    }

    /// Interactive calls: auth and the app API. 30 s of silence fails a dead connection; the
    /// 5-minute total lets a 7 MB statement or receipt upload finish on a slow network.
    public static let standard = Timeouts(request: 30, resource: 300)
    /// Background work with a hard deadline, like an App Intent saving one text.
    public static let short = Timeouts(request: 10, resource: 20)
  }

  public init(timeouts: Timeouts = .standard) {
    session = URLSession(configuration: Self.configuration(timeouts: timeouts))
  }

  /// The configuration, exposed so a test can check it keeps nothing.
  public static func configuration(timeouts: Timeouts) -> URLSessionConfiguration {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.httpCookieStorage = nil
    configuration.httpShouldSetCookies = false
    configuration.httpCookieAcceptPolicy = .never
    configuration.urlCache = nil
    configuration.urlCredentialStorage = nil
    configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
    configuration.timeoutIntervalForRequest = timeouts.request
    configuration.timeoutIntervalForResource = timeouts.resource
    // Fail fast when offline: the caller shows "No connection" instead of a spinner that waits.
    configuration.waitsForConnectivity = false
    return configuration
  }

  public func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
    let data: Data
    let response: URLResponse
    do {
      (data, response) = try await session.data(for: request)
    } catch {
      throw TransportError.from(error)
    }
    guard let http = response as? HTTPURLResponse else { throw TransportError.notHTTP }
    return (data, http)
  }
}
