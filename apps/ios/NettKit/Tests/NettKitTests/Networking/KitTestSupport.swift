import Foundation
import Synchronization

@testable import NettKit

/// A clock tests move by hand: no sleeping, no wall time.
final class TestClock: Sendable {
  private let current: Mutex<Date>

  init(_ start: Date = Date(timeIntervalSince1970: 1_796_000_000)) {
    current = Mutex(start)
  }

  var date: Date { current.withLock { $0 } }

  var now: @Sendable () -> Date { { self.date } }

  func advance(by seconds: TimeInterval) {
    current.withLock { $0 = $0.addingTimeInterval(seconds) }
  }

  var unixSeconds: Int { Int(date.timeIntervalSince1970) }
}

/// Files in the repo, found from this source file (one copy of each fixture, read at test time).
enum KitRepo {
  /// `<repo>/apps/ios/NettKit/Tests/NettKitTests/Networking/KitTestSupport.swift` → `<repo>`.
  static let root: URL = URL(fileURLWithPath: #filePath)
    .deletingLastPathComponent()  // Networking
    .deletingLastPathComponent()  // NettKitTests
    .deletingLastPathComponent()  // Tests
    .deletingLastPathComponent()  // NettKit
    .deletingLastPathComponent()  // ios
    .deletingLastPathComponent()  // apps
    .deletingLastPathComponent()  // repo

  static func url(_ relative: String) -> URL { root.appendingPathComponent(relative) }

  static func data(_ relative: String) throws -> Data { try Data(contentsOf: url(relative)) }

  /// A file under `Tests/NettKitTests/Fixtures/`.
  static func fixture(_ relative: String) throws -> Data {
    try data("apps/ios/NettKit/Tests/NettKitTests/Fixtures/\(relative)")
  }
}

/// JSON helpers for comparing bodies as values, not bytes.
enum KitJSON {
  static func object(_ data: Data?) -> NSDictionary? {
    guard let data, let value = try? JSONSerialization.jsonObject(with: data) else { return nil }
    return value as? NSDictionary
  }

  static func object(_ text: String) -> NSDictionary? { object(Data(text.utf8)) }

  static func array(_ data: Data?) -> NSArray? {
    guard let data, let value = try? JSONSerialization.jsonObject(with: data) else { return nil }
    return value as? NSArray
  }
}

extension URLRequest {
  func header(_ name: String) -> String? { value(forHTTPHeaderField: name) }

  /// Query items in order, decoded.
  var queryItems: [URLQueryItem] {
    url.flatMap { URLComponents(url: $0, resolvingAgainstBaseURL: false)?.queryItems } ?? []
  }
}

/// Opens once; everyone waiting (now or later) goes through. Lets a test hold a response back
/// until it has set up the race it wants, without sleeping.
actor TestGate {
  private var isOpen = false
  private var waiting: [CheckedContinuation<Void, Never>] = []

  func wait() async {
    if isOpen { return }
    await withCheckedContinuation { waiting.append($0) }
  }

  /// How many are parked right now.
  var waiters: Int { waiting.count }

  func open() {
    isOpen = true
    for continuation in waiting { continuation.resume() }
    waiting.removeAll()
  }
}

/// A synthetic GoTrue session body. Tokens are placeholders, never real.
enum GoTrueSamples {
  static let userId = "00000000-0000-4000-8000-000000000001"

  static func session(
    access: String = "access-1", refresh: String = "refresh-1", expiresIn: Int = 3600,
    expiresAt: Int? = nil, email: String? = "person@example.com", user: String = userId
  ) -> String {
    let emailJSON = email.map { "\"\($0)\"" } ?? "null"
    let at = expiresAt.map { "\"expires_at\": \($0)," } ?? ""
    return """
      { "access_token": "\(access)", "token_type": "bearer", "expires_in": \(expiresIn), \(at)
        "refresh_token": "\(refresh)",
        "user": { "id": "\(user)", "aud": "authenticated", "email": \(emailJSON) } }
      """
  }
}

/// The sign-in link as `Config/Identity.xcconfig` ships it (both hosts through the move).
let testSignInLink = SignInLink(
  hosts: ["nettledger.com", "nett-ledger.vercel.app"], path: "/auth/confirm", type: .email, via: "app")!

let testConfig = GoTrueConfig(
  supabaseURL: URL(string: "https://project.supabase.test")!, publishableKey: "sb_publishable_test",
  signInLink: testSignInLink, passkeyRelyingParties: ["nettledger.com", "nett-ledger.vercel.app"])
