import Foundation
import Testing

@testable import NettKit

/// One recorded app API call from `packages/app-api/fixtures` (docs/ios/ARCHITECTURE.md §4.4),
/// read from the repo at test time (one copy, `KitRepo` finds it from `#filePath`).
///
/// Placeholders (`<account:combank>`, `<id:3>`, `<unknown>`, …, fixtures/README.md) are replaced in
/// the whole file by synthetic UUIDs, the same one for the same placeholder, numbered by first
/// appearance. So the ids the test passes to the client are the ids in the expected request, and
/// the response decodes as a real one would.
struct ContractFixture: Sendable {
  struct Request: Decodable, Sendable {
    let method: String
    let path: String
    let query: [String: String]
    let body: JSONValue?
  }

  struct Response: Decodable, Sendable {
    let status: Int
    let body: JSONValue?
    let headers: [String: String]?
  }

  private struct File: Decodable {
    let request: Request
    let response: Response
  }

  struct Missing: Error, CustomStringConvertible {
    let what: String
    var description: String { "fixture: \(what)" }
  }

  static let directory = "packages/app-api/fixtures"

  let name: String
  let request: Request
  let response: Response
  /// Placeholder (`<account:card>`) → the synthetic id that replaced it.
  let ids: [String: String]

  // MARK: Loading

  /// The fixtures in recording order (`index.json`).
  static func indexedNames() throws -> [String] {
    struct Index: Decodable { let order: [String] }
    return try JSONDecoder().decode(Index.self, from: KitRepo.data("\(directory)/index.json")).order
  }

  /// Every fixture file in the directory, whatever the index says.
  static func fileNames() throws -> [String] {
    try FileManager.default.contentsOfDirectory(atPath: KitRepo.url(directory).path)
      .filter { $0.hasSuffix(".json") && $0 != "index.json" }
      .map { String($0.dropLast(".json".count)) }
      .sorted()
  }

  static func load(_ name: String) throws -> ContractFixture {
    let raw = String(decoding: try KitRepo.data("\(directory)/\(name).json"), as: UTF8.self)
    let (text, ids) = substitutingPlaceholders(in: raw)
    let file = try JSONDecoder().decode(File.self, from: Data(text.utf8))
    return ContractFixture(name: name, request: file.request, response: file.response, ids: ids)
  }

  /// `<kind>` or `<kind:name>` (lower case, digits, dashes), as fixtures/README.md lists them.
  /// Two stand for something other than an id: `<audit:…>` is an audit entry's number (`before`
  /// is a number), and `<oversized>` is 65,537 characters (one over the 64 KB body limit).
  static func substitutingPlaceholders(in text: String) -> (String, [String: String]) {
    let placeholder = /<[a-z][a-z-]*(?::[a-z0-9-]+)?>/
    var ids: [String: String] = [:]
    for match in text.matches(of: placeholder) {
      let key = String(match.output)
      guard ids[key] == nil else { continue }
      if key.hasPrefix("<audit:") {
        ids[key] = String(9_000 + ids.count + 1)
      } else if key == "<oversized>" {
        ids[key] = String(repeating: "x", count: oversizedLength)
      } else {
        ids[key] = syntheticID(ids.count + 1)
      }
    }
    let replaced = text.replacing(placeholder) { match in ids[String(match.output)] ?? "" }
    return (replaced, ids)
  }

  /// `<oversized>`'s length: one character over the server's 64 KB JSON body limit.
  static let oversizedLength = 65_537

  /// `00000000-0000-4000-8000-000000000007`: a valid v4-shaped UUID that names nothing real.
  static func syntheticID(_ n: Int) -> String {
    let digits = String(n)
    return "00000000-0000-4000-8000-" + String(repeating: "0", count: max(0, 12 - digits.count)) + digits
  }

  // MARK: Reading the request

  /// The path's segments: `/v1/accounts/<id>/archive` → `["v1", "accounts", "<id>", "archive"]`.
  var segments: [String] { request.path.split(separator: "/").map(String.init) }

  func segment(_ index: Int) throws -> String {
    guard segments.indices.contains(index) else { throw Missing(what: "\(name) has no path segment \(index)") }
    return segments[index]
  }

  func query(_ key: String) -> String? { request.query[key] }

  func queryInt(_ key: String) throws -> Int? {
    guard let text = request.query[key] else { return nil }
    guard let value = Int(text) else { throw Missing(what: "\(name) query \(key) is not a whole number") }
    return value
  }

  func queryInt64(_ key: String) throws -> Int64? {
    try queryInt(key).map(Int64.init)
  }

  func queryBool(_ key: String) throws -> Bool? {
    switch request.query[key] {
    case nil: return nil
    case "true": return true
    case "false": return false
    default: throw Missing(what: "\(name) query \(key) is not a boolean")
    }
  }

  /// A comma list, as the server splits it.
  func queryList(_ key: String) -> [String]? {
    request.query[key].map { $0.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) } }
  }

  /// The request body decoded as the client's input type (with the app's own decoder).
  func body<T: Decodable>(_ type: T.Type) throws -> T {
    guard let body = request.body else { throw Missing(what: "\(name) has no request body") }
    return try JSONDecoder.nett.decode(T.self, from: JSONEncoder().encode(body))
  }

  // MARK: Serving the response

  /// The recorded response as a transport reply (`Content-Type: application/json` with a body).
  func reply() throws -> RecordingTransport.Reply {
    var headers = response.headers ?? [:]
    guard let body = response.body else { return .empty(response.status, headers: headers) }
    headers["content-type"] = "application/json; charset=utf-8"
    return .response(status: response.status, body: try JSONEncoder().encode(body), headers: headers)
  }

  /// What the fixture records in the error envelope, including optional AI details.
  var errorEnvelope: (code: String, message: String, refusal: String?, reason: String?)? {
    guard case .object(let root)? = response.body, case .object(let error)? = root["error"],
      case .string(let code)? = error["code"], case .string(let message)? = error["message"]
    else { return nil }
    return (code, message, error["refusal"]?.stringValue, error["reason"]?.stringValue)
  }
}
