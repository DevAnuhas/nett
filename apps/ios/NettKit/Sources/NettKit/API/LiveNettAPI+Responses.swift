import Foundation

// What comes back: 2xx bodies decoded (and unwrapped where the server wraps a list), everything
// else mapped to `APIError` (docs/ios/ARCHITECTURE.md §4.1). No message here ever carries a
// response body, a token or a URL.

extension LiveNettAPI {
  // MARK: Wrapped lists

  /// `GET /v1/institutions`: `{ institutions }`.
  struct InstitutionsBody: Decodable, Sendable {
    let institutions: [InstitutionView]
  }

  /// `GET /v1/rules`: `{ rules }`.
  struct RulesBody: Decodable, Sendable {
    let rules: [RuleView]
  }

  /// `GET /v1/merchant-logos`: `{ logos }`.
  struct MerchantLogosBody: Decodable, Sendable {
    let logos: [String: String]
  }

  /// `GET /v1/people`: `{ people }` (= MCP `get_people_balances`).
  struct PeopleBody: Decodable, Sendable {
    let people: [PersonBalance]
  }

  /// `GET /v1/devices`: `{ devices }`.
  struct DevicesBody: Decodable, Sendable {
    let devices: [DeviceView]
  }

  /// `GET /v1/audit`: `{ entries }`.
  struct AuditBody: Decodable, Sendable {
    let entries: [AuditEntryView]
  }

  // MARK: Decoding

  /// `data` as `T` with `JSONDecoder.nett`. A failure names the type and where in the JSON it
  /// broke (`TransactionDetail at lines[2].amount.minor`), never a value from the body.
  static func decode<T: Decodable>(_ type: T.Type, from data: Data) throws(APIError) -> T {
    do {
      return try JSONDecoder.nett.decode(T.self, from: data)
    } catch let error as DecodingError {
      throw .decoding("\(String(describing: T.self)) at \(codingPath(of: error))")
    } catch {
      throw .decoding("\(String(describing: T.self)) at \(codingPath([]))")
    }
  }

  /// Where a `DecodingError` happened; for a missing key, the path to that key.
  static func codingPath(of error: DecodingError) -> String {
    switch error {
    case .keyNotFound(let key, let context): codingPath(context.codingPath + [key])
    case .typeMismatch(_, let context), .valueNotFound(_, let context), .dataCorrupted(let context):
      codingPath(context.codingPath)
    @unknown default: codingPath([])
    }
  }

  /// `queue.groups[0].bestOptionId`; `(root)` for the top level.
  static func codingPath(_ keys: [any CodingKey]) -> String {
    var path = ""
    for key in keys {
      if let index = key.intValue {
        path += "[\(index)]"
      } else {
        path += (path.isEmpty ? "" : ".") + key.stringValue
      }
    }
    return path.isEmpty ? "(root)" : path
  }

  // MARK: Failures

  /// The server's error envelope: `{ "error": { "code", "message" } }`, plus the AI errors' own
  /// field when it is one of them (docs/ai.md §10.2): `reason` (`ai_unavailable`) or `refusal`
  /// (a proposal's `conflict`).
  struct ErrorEnvelope: Decodable, Sendable {
    struct Body: Decodable, Sendable {
      let code: String
      let message: String?
      let reason: String?
      let refusal: String?
    }

    let error: Body
  }

  /// What a non-2xx response means: the envelope's code when the body is one, else the status
  /// (a gateway or proxy in front of the function answers in its own shape). `Retry-After` goes
  /// with a rate limit.
  static func error(status: Int, body: Data, retryAfter: Int?) -> APIError {
    if let envelope = try? JSONDecoder().decode(ErrorEnvelope.self, from: body) {
      let body = envelope.error
      return APIError(
        serverCode: body.code, message: body.message ?? "", retryAfter: retryAfter, reason: body.reason,
        refusal: body.refusal)
    }
    return error(status: status, retryAfter: retryAfter)
  }

  /// The status fallback: the codes of §4.1 by their status; `userMessage` then shows the app's
  /// own wording (the message is empty). 405, other 4xx and 5xx are `.server`.
  ///
  /// A 404 without the app API's envelope is never a missing record: the API answers those with
  /// its own envelope, so a bare 404 is the gateway saying the function itself is not there (not
  /// deployed, "Requested function was not found"). It and a gateway's 502/503/504 are
  /// `.serviceUnavailable`: "can't be reached", retryable, never a sign-out.
  static func error(status: Int, retryAfter: Int?) -> APIError {
    switch status {
    case 400: .invalidInput("")
    case 401: .unauthorized
    case 403: .permissionDenied("")
    case 404, 502, 503, 504: .serviceUnavailable
    case 409: .conflict("")
    case 413: .payloadTooLarge("")
    case 422: .unsupported("")
    case 429: .rateLimited(retryAfter: retryAfter)
    default: .server("HTTP \(status)")
    }
  }

  /// A failure without an HTTP response. The caller's own cancellation stays a
  /// `CancellationError` (nothing to show); no connection or no answer in time is `.offline`.
  static func failure(for error: TransportError) -> any Error {
    switch error {
    case .offline, .timedOut: APIError.offline
    case .cancelled: CancellationError()
    case .notHTTP: APIError.server("The answer was not HTTP.")
    case .failed(let code): APIError.server("The connection failed (URL error \(code)).")
    }
  }

  /// A failure of the token provider (`SessionManager`): the session is gone (refresh token
  /// refused, signed out) -> `.unauthorized`; no connection -> `.offline`; GoTrue's rate limit ->
  /// `.rateLimited`; a cancelled refresh -> `CancellationError`; anything else -> `.server`.
  static func failure(for error: AuthError) -> any Error {
    switch error {
    case .signedOut, .sessionExpired, .unauthorized: APIError.unauthorized
    case .offline: APIError.offline
    case .cancelled: CancellationError()
    case .tooManyRequests(let retryAfter): APIError.rateLimited(retryAfter: retryAfter)
    default: APIError.server("The session could not be refreshed.")
    }
  }
}
