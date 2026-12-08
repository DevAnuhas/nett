import Foundation

// How a call becomes a URLRequest: the path under `/v1`, the query the way the server parses it
// (packages/app-api/src/query.ts), the JSON body and the headers (docs/ios/ARCHITECTURE.md §4.1).

extension LiveNettAPI {
  /// One app API call before it is sent: no token yet (that is added per attempt).
  struct Endpoint: Sendable, Equatable {
    enum Method: String, Sendable {
      case get = "GET"
      case post = "POST"
      case patch = "PATCH"
      case delete = "DELETE"
    }

    var method: Method
    /// Path segments after `/v1`, unencoded (`["transactions", id, "void"]`).
    var segments: [String]
    var query: Query
    /// The JSON body, already encoded with `JSONEncoder.nett`; nil for calls without one.
    var body: Data?
    /// Seconds of silence before giving up on the answer; nil: the transport's (30 s).
    var timeout: TimeInterval?

    static func get(_ segments: String..., query: Query = Query()) -> Endpoint {
      Endpoint(method: .get, segments: segments, query: query, body: nil)
    }

    /// A POST without a body (archive, dismiss, undo).
    static func post(_ segments: String...) -> Endpoint {
      Endpoint(method: .post, segments: segments, query: Query(), body: nil)
    }

    static func post(_ segments: String..., json body: some Encodable) throws(APIError) -> Endpoint {
      Endpoint(method: .post, segments: segments, query: Query(), body: try LiveNettAPI.encode(body))
    }

    static func patch(
      _ segments: String..., query: Query = Query(), json body: some Encodable
    ) throws(APIError) -> Endpoint {
      Endpoint(method: .patch, segments: segments, query: query, body: try LiveNettAPI.encode(body))
    }

    static func delete(_ segments: String..., query: Query = Query()) -> Endpoint {
      Endpoint(method: .delete, segments: segments, query: query, body: nil)
    }

    /// The same call, waiting up to `seconds` of silence for its answer (URLSession honours a
    /// request's own timeout over the session's).
    func waiting(_ seconds: TimeInterval) -> Endpoint {
      var endpoint = self
      endpoint.timeout = seconds
      return endpoint
    }

    /// `/v1/<segments>`, each segment percent-encoded on its own. An empty segment would make the
    /// path name another endpoint (`/v1/transactions/` is the list: the server ignores a trailing
    /// slash), so it is refused here as the server refuses a malformed id: not found.
    func path() throws(APIError) -> String {
      var path = "/v1"
      for segment in segments {
        guard !segment.isEmpty,
          let encoded = segment.addingPercentEncoding(withAllowedCharacters: LiveNettAPI.segmentCharacters)
        else { throw .notFound(LiveNettAPI.notFoundMessage) }
        path += "/" + encoded
      }
      return path
    }
  }

  /// Query parameters as `queryObject` reads them: lists comma separated, whole numbers as digits,
  /// booleans `true`/`false`. A nil or empty value is left out (the server treats an empty value
  /// as none, and an unknown or repeated key is a 400, so nothing extra is ever sent).
  struct Query: Sendable, Equatable {
    private(set) var items: [URLQueryItem] = []

    mutating func add(_ name: String, _ value: String?) {
      guard let value, !value.isEmpty else { return }
      items.append(URLQueryItem(name: name, value: value))
    }

    mutating func add(_ name: String, _ value: Int?) {
      add(name, value.map { String($0) })
    }

    mutating func add(_ name: String, _ value: Int64?) {
      add(name, value.map { String($0) })
    }

    mutating func add(_ name: String, _ value: Bool?) {
      add(name, value.map { $0 ? "true" : "false" })
    }

    /// One raw-value parameter (`groupBy=category`).
    mutating func add<Value: RawRepresentable>(_ name: String, _ value: Value?) where Value.RawValue == String {
      add(name, value?.rawValue)
    }

    /// `state=estimated,needs_review`. An empty list is left out.
    mutating func add<Value: RawRepresentable>(_ name: String, list values: [Value]?)
    where Value.RawValue == String {
      add(name, values?.map(\.rawValue).filter { !$0.isEmpty }.joined(separator: ","))
    }
  }

  /// RFC 3986 unreserved characters without ".": every other character of a path segment is
  /// percent-encoded, so no id can turn into `.` / `..` (a dot segment) or another route.
  static let segmentCharacters = CharacterSet(
    charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_~")

  /// What the server answers for an id that names nothing (B-001).
  static let notFoundMessage = "Not found."

  /// `contentBase64` limit of `POST /v1/imports` and `POST /v1/receipts` (the server's schema:
  /// 7,000,000 characters, which is exactly 5,250,000 decoded bytes).
  static let maxBase64Characters = 7_000_000

  /// What the server says about a file over the limit.
  static let fileTooLargeMessage = "The file is too large (at most 5 MB)."

  /// Refuses a file the server would refuse, before megabytes go up over a phone connection.
  static func checkUpload(_ contentBase64: String) throws(APIError) {
    guard contentBase64.utf8.count <= maxBase64Characters else { throw .payloadTooLarge(fileTooLargeMessage) }
  }

  /// `TransactionFilter` as `GET /v1/transactions` reads it, in the server's key order.
  static func query(_ filter: TransactionFilter) -> Query {
    var query = Query()
    query.add("accountId", filter.accountId)
    query.add("categoryId", filter.categoryId)
    query.add("personId", filter.personId)
    query.add("projectId", filter.projectId)
    query.add("state", list: filter.state)
    query.add("kind", list: filter.kind)
    query.add("from", filter.from)
    query.add("to", filter.to)
    query.add("search", filter.search)
    query.add("minAbsMinor", filter.minAbsMinor)
    query.add("limit", filter.limit)
    query.add("cursor", filter.cursor)
    return query
  }

  /// `SpendingQuery` as `GET /v1/spending` reads it.
  static func query(_ spending: SpendingQuery) -> Query {
    var query = Query()
    query.add("from", spending.from)
    query.add("to", spending.to)
    query.add("groupBy", spending.groupBy)
    query.add("includeProjects", spending.includeProjects)
    return query
  }

  /// A request body as JSON. Encoding fails only for values JSON cannot hold (a non-finite number
  /// inside an unknown variant): the request is refused before it is sent.
  static func encode(_ body: some Encodable) throws(APIError) -> Data {
    do {
      return try JSONEncoder.nett.encode(body)
    } catch {
      throw .invalidInput("This change could not be sent: it has a value Nett cannot read.")
    }
  }

  /// The request for `endpoint` with every header but `Authorization` (added per attempt).
  func urlRequest(for endpoint: Endpoint) throws(APIError) -> URLRequest {
    let url = HTTPRequestBuilder.url(
      baseURL, path: try endpoint.path(), query: endpoint.query.items.map { ($0.name, $0.value ?? "") })
    var request = URLRequest(url: url)
    request.httpMethod = endpoint.method.rawValue
    if let timeout = endpoint.timeout { request.timeoutInterval = timeout }
    request.setValue(client, forHTTPHeaderField: "X-Nett-Client")
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    if let body = endpoint.body {
      request.httpBody = body
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    }
    return request
  }
}
