import Foundation
import Testing

@testable import NettKit

@Suite("Shell: deep links")
struct DeepLinkTests {
  static let uuid = "0b5c1d2e-3f40-4a5b-8c6d-7e8f90a1b2c3"

  @Test(
    "nett://open/... opens the place it names",
    arguments: [
      ("nett://open/questions", DeepLink.questions(focus: nil)),
      ("nett://open/questions?q=\(uuid)", .questions(focus: uuid)),
      ("nett://open/timeline", .timeline(transaction: nil)),
      ("nett://open/timeline?t=\(uuid)", .timeline(transaction: uuid)),
      ("nett://open/cash-count", .cashCount),
      ("nett://open/import/\(uuid)", .importResult(id: uuid)),
      ("nett://open/setup/text-capture", .textCapture),
      ("nett://open", .home),
      ("nett://open/", .home),
      ("NETT://OPEN/cash-count", .cashCount),
    ])
  func known(url: String, link: DeepLink) {
    #expect(DeepLink(url: URL(string: url)!) == link)
  }

  @Test(
    "anything else is not a deep link",
    arguments: [
      "nett://auth/callback?code=abc",
      "nett://open/settings",
      "nett://open/questions?q=",
      "nett://open/questions?q",
      "nett://open/questions?q=a&q=b",
      "nett://open/questions?q=../../etc",
      "nett://open/questions?x=1",
      "nett://open/timeline?t=\(String(repeating: "a", count: 65))",
      "nett://open/import/",
      "nett://open/import/a/b",
      "nett://open/cash-count?accountId=1",
      "nett://open/questions/",
      "nett://open/questions#top",
      "nett://user@open/questions",
      "nett://open:80/questions",
      "https://nett-ledger.vercel.app/questions",
      "other://open/questions",
    ])
  func refused(url: String) {
    #expect(DeepLink(url: URL(string: url)!) == nil)
  }

  @Test("a configured scheme replaces nett")
  func otherScheme() {
    #expect(DeepLink(url: URL(string: "nettdev://open/cash-count")!, scheme: "nettdev") == .cashCount)
    #expect(DeepLink(url: URL(string: "nett://open/cash-count")!, scheme: "nettdev") == nil)
  }

  @Test(
    "a notification's in-app path, never a URL elsewhere",
    arguments: [
      ("/questions?q=\(uuid)", DeepLink?.some(.questions(focus: uuid))),
      ("/timeline?t=\(uuid)", .timeline(transaction: uuid)),
      ("/", .home),
      ("/questions", .questions(focus: nil)),
      ("https://evil.example/questions", nil),
      ("//evil.example/questions", nil),
      ("questions", nil),
      ("/rules", nil),
      ("", nil),
    ])
  func inAppPaths(path: String, link: DeepLink?) {
    #expect(DeepLink(inAppPath: path) == link)
  }

  @Test("pending routes from widgets and the share extension")
  func pendingRoutes() {
    #expect(DeepLink(pendingRoute: "cash-count") == .cashCount)
    #expect(DeepLink(pendingRoute: "questions") == .questions(focus: nil))
    #expect(DeepLink(pendingRoute: "import/abc-123") == .importResult(id: "abc-123"))
    #expect(DeepLink(pendingRoute: "/cash-count") == nil)
    #expect(DeepLink(pendingRoute: "import/") == nil)
    #expect(DeepLink(pendingRoute: "unknown") == nil)
  }

  @Test("a pending route is followed once, and dropped when stale, from the future or unknown")
  func pendingFile() throws {
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let now = Date(timeIntervalSince1970: 1_796_000_000)

    try DeepLink.Pending.write("cash-count", at: now - 30, in: directory)
    #expect(DeepLink.Pending.take(from: directory, now: now) == .cashCount)
    #expect(DeepLink.Pending.take(from: directory, now: now) == nil, "taken once")

    try DeepLink.Pending.write("questions", at: now - DeepLink.Pending.maxAge - 1, in: directory)
    #expect(DeepLink.Pending.take(from: directory, now: now) == nil)
    #expect(DeepLink.Pending.store(in: directory).read() == nil, "a stale route is deleted too")

    try DeepLink.Pending.write("questions", at: now + 3600, in: directory)
    #expect(DeepLink.Pending.take(from: directory, now: now) == nil)

    try DeepLink.Pending.write("rm -rf", at: now, in: directory)
    #expect(DeepLink.Pending.take(from: directory, now: now) == nil)

    #expect(DeepLink.Pending.take(from: directory, now: now) == nil, "no file: nothing")
  }

  @Test("the file keeps the contract's shape: { route, at }")
  func pendingShape() throws {
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    try DeepLink.Pending.write("import/abc", at: Date(timeIntervalSince1970: 0), in: directory)
    let data = try Data(contentsOf: directory.appendingPathComponent("pending-route.json"))
    let object = try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
    #expect(Set(object.keys) == ["route", "at"])
    #expect(object["route"] as? String == "import/abc")
    #expect(object["at"] as? String == "1970-01-01T00:00:00.000Z")
  }
}

@Suite("Shell: preferences")
struct PreferencesTests {
  @Test("typed values round-trip; removing forgets them")
  func roundTrip() {
    let preferences = Preferences.inMemory()
    #expect(preferences.value(PreferenceKeys.appLock) == nil)
    preferences.set(AppLockSettings(isEnabled: true, delay: .immediately), for: PreferenceKeys.appLock)
    #expect(preferences.value(PreferenceKeys.appLock) == AppLockSettings(isEnabled: true, delay: .immediately))
    preferences.remove(PreferenceKeys.appLock)
    #expect(preferences.value(PreferenceKeys.appLock) == nil)
  }

  @Test("a value that no longer decodes reads as nothing")
  func undecodable() {
    let store = InMemoryPreferenceStore()
    store.set(Data("not json".utf8), forKey: PreferenceKeys.appLock.name)
    #expect(Preferences(store: store).value(PreferenceKeys.appLock) == nil)
  }

  @Test("per-user keys never mix accounts")
  func perUser() {
    let preferences = Preferences.inMemory()
    preferences.set(true, for: PreferenceKeys.captureStopped(userId: "User-A"))
    #expect(preferences.value(PreferenceKeys.captureStopped(userId: "user-a")) == true)
    #expect(preferences.value(PreferenceKeys.captureStopped(userId: "user-b")) == nil)
  }

  @Test("UserDefaults stores and removes data")
  func userDefaults() {
    let suite = "nett.tests.\(UUID().uuidString)"
    defer { UserDefaults().removePersistentDomain(forName: suite) }
    let store = UserDefaultsPreferenceStore(suiteName: suite)
    store.set(Data([1, 2, 3]), forKey: "k")
    #expect(store.data(forKey: "k") == Data([1, 2, 3]))
    store.set(nil, forKey: "k")
    #expect(store.data(forKey: "k") == nil)
  }
}
