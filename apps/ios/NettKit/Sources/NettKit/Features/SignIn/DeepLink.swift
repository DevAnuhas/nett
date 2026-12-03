import Foundation

/// A place in the app a link can open (docs/ios/ARCHITECTURE.md §6, §8, §10.1). The app maps each
/// to an `AppRoute`. Any app or web page can open a `nett://` URL, so parsing is strict (as for
/// `AuthCallback`): the exact scheme and host, known paths only, ids in a safe alphabet, and
/// nothing from the URL is ever shown. Anything else is not a deep link (`nil`).
public enum DeepLink: Sendable, Equatable {
  case home
  /// Questions, optionally on one question.
  case questions(focus: String?)
  /// Timeline, optionally with one transaction's detail open.
  case timeline(transaction: String?)
  case cashCount
  case importResult(id: String)
  case textCapture

  /// `nett://open/...` (the custom scheme; the configured one is passed in).
  public init?(url: URL, scheme: String = "nett") {
    guard url.absoluteString.count <= Self.maxURLLength,
      let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
      parts.scheme?.lowercased() == scheme.lowercased(), parts.host?.lowercased() == "open",
      parts.user == nil, parts.password == nil, parts.port == nil, parts.fragment == nil
    else { return nil }
    self.init(path: parts.percentEncodedPath, query: parts.percentEncodedQuery)
  }

  /// An in-app path, as a notification's `userInfo.url` carries it (`/questions?q=<id>`,
  /// `/timeline?t=<id>`): a path only, never a full URL to somewhere else.
  public init?(inAppPath value: String) {
    guard value.count <= Self.maxURLLength, value.hasPrefix("/"), !value.hasPrefix("//"),
      let parts = URLComponents(string: value), parts.scheme == nil, parts.host == nil,
      parts.fragment == nil
    else { return nil }
    self.init(path: parts.percentEncodedPath, query: parts.percentEncodedQuery)
  }

  /// A widget's or the share extension's pending route (`cash-count`, `questions`, `import/<id>`).
  public init?(pendingRoute route: String) {
    guard !route.hasPrefix("/") else { return nil }
    self.init(inAppPath: "/" + route)
  }

  private init?(path: String, query: String?) {
    let segments = path.split(separator: "/", omittingEmptySubsequences: false).dropFirst().map(String.init)
    guard let params = Self.parameters(query) else { return nil }
    func only(_ allowed: Set<String>) -> Bool { Set(params.keys).isSubset(of: allowed) }
    if segments == [] || segments == [""] {
      guard params.isEmpty else { return nil }
      self = .home
    } else if segments == ["questions"] {
      guard only(["q"]), let focus = Self.id(params["q"]) else { return nil }
      self = .questions(focus: focus)
    } else if segments == ["timeline"] {
      guard only(["t"]), let transaction = Self.id(params["t"]) else { return nil }
      self = .timeline(transaction: transaction)
    } else if segments == ["cash-count"] {
      guard params.isEmpty else { return nil }
      self = .cashCount
    } else if segments.count == 2, segments[0] == "import" {
      guard params.isEmpty, Self.isId(segments[1]) else { return nil }
      self = .importResult(id: segments[1])
    } else if segments == ["setup", "text-capture"] {
      guard params.isEmpty else { return nil }
      self = .textCapture
    } else {
      return nil
    }
  }

  static let maxURLLength = 2048

  /// UUIDs and the mock's ids: letters, digits, `-` and `_`, at most 64.
  static func isId(_ value: String) -> Bool {
    value.wholeMatch(of: /[A-Za-z0-9_-]{1,64}/) != nil
  }

  /// `.some(nil)` when absent, `.some(id)` when valid, `nil` (refuse) when present but invalid.
  private static func id(_ value: String??) -> String?? {
    guard let value else { return .some(nil) }
    guard let value, isId(value) else { return nil }
    return .some(value)
  }

  /// Each parameter at most once; percent-decoded.
  private static func parameters(_ query: String?) -> [String: String?]? {
    guard let query, !query.isEmpty else { return [:] }
    var result: [String: String?] = [:]
    for pair in query.split(separator: "&", omittingEmptySubsequences: false) {
      let parts = pair.split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false)
      guard let rawKey = parts.first, let key = String(rawKey).removingPercentEncoding, !key.isEmpty,
        result[key] == nil
      else { return nil }
      let value = parts.count == 2 ? String(parts[1]).removingPercentEncoding : nil
      if parts.count == 2, value == nil { return nil }
      result[key] = .some(value)
    }
    return result
  }
}

extension DeepLink {
  /// `pending-route.json` in the App Group (§6): a widget or the share extension asks the app to
  /// open somewhere the next time it comes forward.
  public struct Pending: Codable, Sendable, Equatable {
    /// `cash-count`, `questions` or `import/<id>`.
    public var route: String
    public var at: Date

    public init(route: String, at: Date) {
      self.route = route
      self.at = at
    }

    /// Older than this, the person has moved on: the route is dropped, not followed.
    public static let maxAge: TimeInterval = 10 * 60

    public static func store(in directory: URL) -> SharedFileStore<Pending> {
      SharedFileStore(directory: directory, fileName: SharedFileName.pendingRoute)
    }

    /// For widgets and the share extension: ask the app to open `route`.
    public static func write(_ route: String, at date: Date = Date(), in directory: URL) throws {
      try store(in: directory).write(Pending(route: route, at: date))
    }

    /// Reads and deletes the pending route (once: a route is followed at most one time). A route
    /// that is stale, from the future (a changed clock), or unknown is dropped.
    public static func take(from directory: URL, now: Date) -> DeepLink? {
      let file = store(in: directory)
      guard let pending = file.read() else { return nil }
      try? file.delete()
      let age = now.timeIntervalSince(pending.at)
      guard age >= -60, age <= maxAge else { return nil }
      return DeepLink(pendingRoute: pending.route)
    }
  }
}
