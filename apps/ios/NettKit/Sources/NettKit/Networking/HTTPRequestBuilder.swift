import Foundation

/// Small, explicit helpers for building requests the same way on every client.
enum HTTPRequestBuilder {
  /// Characters `URLSearchParams` (application/x-www-form-urlencoded) leaves as they are. auth-js
  /// builds GoTrue query strings with `URLSearchParams`, so `nett://auth/callback` goes out as
  /// `nett%3A%2F%2Fauth%2Fcallback`; we encode the same way.
  private static let formUnreserved: CharacterSet = {
    var set = CharacterSet()
    set.insert(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789*-._")
    return set
  }()

  /// One query value or name, form-encoded (a space becomes `+`).
  static func formEncode(_ value: String) -> String {
    value.split(separator: " ", omittingEmptySubsequences: false)
      .map { $0.addingPercentEncoding(withAllowedCharacters: formUnreserved) ?? "" }
      .joined(separator: "+")
  }

  /// `base` + `path` + `?name=value&…` in the given order (order matters for tests and caches).
  static func url(_ base: URL, path: String, query: [(String, String)] = []) -> URL {
    var string = base.absoluteString
    while string.hasSuffix("/") { string.removeLast() }
    string += path
    if !query.isEmpty {
      string += "?" + query.map { "\(formEncode($0.0))=\(formEncode($0.1))" }.joined(separator: "&")
    }
    // Every piece above is either the configured base, a constant path or encoded: always valid.
    guard let url = URL(string: string) else { preconditionFailure("unbuildable URL") }
    return url
  }

  /// JSON the same way everywhere: sorted keys (stable bytes), slashes left alone.
  static func jsonEncoder() -> JSONEncoder {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
    return encoder
  }

  /// The `Retry-After` header in whole seconds, when it is a non-negative integer.
  static func retryAfter(_ response: HTTPURLResponse) -> Int? {
    guard let value = response.value(forHTTPHeaderField: "Retry-After"),
      let seconds = Int(value.trimmingCharacters(in: .whitespaces)), seconds >= 0
    else { return nil }
    return seconds
  }
}
