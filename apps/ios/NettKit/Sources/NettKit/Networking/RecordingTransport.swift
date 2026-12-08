import Foundation
import Synchronization

/// A test double for `HTTPTransport`: answers from a script (or a handler) and records every
/// request it was given, in order. Lives in the library so app-side tests and previews can use it.
public final class RecordingTransport: HTTPTransport {
  /// One scripted answer.
  public enum Reply: Sendable, Equatable {
    case response(status: Int, body: Data, headers: [String: String])
    case failure(TransportError)

    /// A JSON body given as text, with `Content-Type: application/json`.
    public static func json(
      _ status: Int, _ body: String = "{}", headers: [String: String] = [:]
    ) -> Reply {
      var all = ["Content-Type": "application/json"]
      all.merge(headers) { _, given in given }
      return .response(status: status, body: Data(body.utf8), headers: all)
    }

    /// An empty body (204 and friends).
    public static func empty(_ status: Int, headers: [String: String] = [:]) -> Reply {
      .response(status: status, body: Data(), headers: headers)
    }
  }

  /// Thrown when a request arrives after the script ran out: a test sent more than it expected.
  public struct Unscripted: Error, Equatable, Sendable {
    public let method: String
    public let path: String
  }

  public typealias Handler = @Sendable (URLRequest) async throws -> Reply

  private struct State {
    var requests: [URLRequest] = []
    var script: [Reply] = []
  }

  private let state: Mutex<State>
  private let handler: Handler?

  /// Answers each request with the next reply, in order.
  public init(_ script: [Reply]) {
    state = Mutex(State(script: script))
    handler = nil
  }

  /// Answers each request by calling `handler` (it may suspend, to hold a response back).
  public init(handler: @escaping Handler) {
    state = Mutex(State())
    self.handler = handler
  }

  /// Every request received so far, in arrival order.
  public var requests: [URLRequest] {
    state.withLock { $0.requests }
  }

  /// Scripted replies not used yet.
  public var remaining: Int {
    state.withLock { $0.script.count }
  }

  public func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
    let scripted: Reply? = state.withLock { state in
      state.requests.append(request)
      guard handler == nil, !state.script.isEmpty else { return nil }
      return state.script.removeFirst()
    }
    let reply: Reply
    if let handler {
      reply = try await handler(request)
    } else if let scripted {
      reply = scripted
    } else {
      throw Unscripted(method: request.httpMethod ?? "GET", path: request.url?.path ?? "")
    }
    switch reply {
    case .failure(let error):
      throw error
    case .response(let status, let body, let headers):
      guard
        let url = request.url,
        let response = HTTPURLResponse(
          url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers)
      else { throw TransportError.notHTTP }
      return (body, response)
    }
  }
}
