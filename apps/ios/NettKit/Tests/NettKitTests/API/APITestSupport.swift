import Foundation
import Synchronization
import Testing

@testable import NettKit

/// The base URL every API test uses (the shape of the real one: a path under the host).
let apiTestBaseURL = URL(string: "https://project.supabase.test/functions/v1/app")!
/// `X-Nett-Client` in tests.
let apiTestClient = "ios/1.0 (7)"

/// A token provider with a script: hands out `current`; a forced refresh moves to the next token
/// (`<prefix>-2`, `-3`, …). Either call can be made to fail. Counts both. No single-flight: tests
/// that need it use `SingleFlightTokens` or the real `SessionManager`.
final class ScriptedTokens: AccessTokenProviding {
  private struct State {
    var current: String
    var generation = 1
    var validCalls = 0
    var refreshes = 0
    var validError: AuthError?
    var refreshError: AuthError?
  }

  private let prefix: String
  private let state: Mutex<State>

  init(prefix: String = "access", validError: AuthError? = nil, refreshError: AuthError? = nil) {
    self.prefix = prefix
    state = Mutex(State(current: "\(prefix)-1", validError: validError, refreshError: refreshError))
  }

  var current: String { state.withLock { $0.current } }
  var validCalls: Int { state.withLock { $0.validCalls } }
  var refreshes: Int { state.withLock { $0.refreshes } }

  func validAccessToken() async throws(AuthError) -> String {
    let (token, error) = state.withLock { state in
      state.validCalls += 1
      return (state.current, state.validError)
    }
    if let error { throw error }
    return token
  }

  func forceRefresh() async throws(AuthError) -> String {
    let result: Result<String, AuthError> = state.withLock { state in
      state.refreshes += 1
      if let error = state.refreshError { return .failure(error) }
      state.generation += 1
      state.current = "\(prefix)-\(state.generation)"
      return .success(state.current)
    }
    return try result.get()
  }
}

/// A provider that refreshes like `SessionManager`: one refresh at a time, every forced refresh
/// while one is in flight joins it. The refresh waits for `gate` (open it to let it finish), so a
/// test can line up a wave of 401s first. `refreshes` counts real refreshes, not callers.
actor SingleFlightTokens: AccessTokenProviding {
  private(set) var current = "access-1"
  private(set) var refreshes = 0
  /// Callers inside `forceRefresh` right now.
  private(set) var waiting = 0
  private var inFlight: Task<String, Never>?
  private let gate: TestGate

  init(gate: TestGate) {
    self.gate = gate
  }

  func validAccessToken() async throws(AuthError) -> String { current }

  func forceRefresh() async throws(AuthError) -> String {
    waiting += 1
    defer { waiting -= 1 }
    if let inFlight { return await inFlight.value }
    refreshes += 1
    let next = "access-\(refreshes + 1)"
    let gate = gate
    // Isolated to this actor: the new token and the end of the flight land together.
    let task = Task {
      await gate.wait()
      self.current = next
      self.inFlight = nil
      return next
    }
    inFlight = task
    return await task.value
  }
}

enum APITest {
  /// A client over `transport` with `tokens`.
  static func api(_ transport: any HTTPTransport, tokens: any AccessTokenProviding = ScriptedTokens()) -> LiveNettAPI {
    LiveNettAPI(baseURL: apiTestBaseURL, transport: transport, tokens: tokens, client: apiTestClient)
  }

  /// A client whose transport answers every request with `reply`.
  static func api(answering reply: RecordingTransport.Reply, tokens: any AccessTokenProviding = ScriptedTokens())
    -> (LiveNettAPI, RecordingTransport)
  {
    let transport = RecordingTransport(handler: { _ in reply })
    return (api(transport, tokens: tokens), transport)
  }

  /// The path of a request, still percent-encoded.
  static func path(_ request: URLRequest) -> String {
    request.url?.path(percentEncoded: true) ?? ""
  }

  /// The API path (`/v1/...`) of a request: its path without the base URL's.
  static func apiPath(_ request: URLRequest) -> String {
    let full = path(request)
    let base = apiTestBaseURL.path(percentEncoded: true)
    return full.hasPrefix(base) ? String(full.dropFirst(base.count)) : full
  }

  /// The query as `URLSearchParams` reads it (`+` is a space, then percent-decoding), in order.
  static func formQuery(_ request: URLRequest) -> [(String, String)] {
    guard let query = request.url?.query(percentEncoded: true), !query.isEmpty else { return [] }
    return query.split(separator: "&", omittingEmptySubsequences: true).map { pair in
      let parts = pair.split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false)
      return (formDecode(parts[0]), parts.count > 1 ? formDecode(parts[1]) : "")
    }
  }

  /// The query as a dictionary; a repeated key fails the test (the server refuses it).
  static func formQueryObject(
    _ request: URLRequest, sourceLocation: SourceLocation = #_sourceLocation
  ) -> [String: String] {
    var object: [String: String] = [:]
    for (name, value) in formQuery(request) {
      #expect(object[name] == nil, "query key \(name) is repeated", sourceLocation: sourceLocation)
      object[name] = value
    }
    return object
  }

  private static func formDecode(_ text: Substring) -> String {
    String(text).replacingOccurrences(of: "+", with: " ").removingPercentEncoding ?? "<undecodable>"
  }

  /// JSON as a strict value (`true` is not `1`, `1` is not `"1"`).
  static func json(_ data: Data?) throws -> JSONValue? {
    guard let data, !data.isEmpty else { return nil }
    return try JSONDecoder().decode(JSONValue.self, from: data)
  }

  static func json(_ text: String) throws -> JSONValue {
    try JSONDecoder().decode(JSONValue.self, from: Data(text.utf8))
  }

  /// The JSON body a request carries.
  static func body(_ request: URLRequest) throws -> JSONValue? {
    try json(request.httpBody)
  }

  /// Runs `body`, which must fail with exactly `expected`.
  static func expectError<T>(
    _ expected: APIError, sourceLocation: SourceLocation = #_sourceLocation, _ body: () async throws -> T
  ) async {
    do {
      _ = try await body()
      Issue.record("expected \(expected), got success", sourceLocation: sourceLocation)
    } catch let error as APIError {
      #expect(error == expected, sourceLocation: sourceLocation)
    } catch {
      Issue.record("expected \(expected), got \(error)", sourceLocation: sourceLocation)
    }
  }

  /// Runs `body`, which must fail with a `CancellationError`.
  static func expectCancellation<T>(
    sourceLocation: SourceLocation = #_sourceLocation, _ body: () async throws -> T
  ) async {
    do {
      _ = try await body()
      Issue.record("expected cancellation, got success", sourceLocation: sourceLocation)
    } catch is CancellationError {
      // expected
    } catch {
      Issue.record("expected CancellationError, got \(error)", sourceLocation: sourceLocation)
    }
  }
}
