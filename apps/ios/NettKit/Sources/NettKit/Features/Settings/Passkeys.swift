import Foundation
import Observation

/// Settings → Passkeys (the web's PasskeysSection): list, rename, remove, add, through GoTrue.
@MainActor
@Observable
public final class PasskeysModel {
  public private(set) var items: [PasskeyInfo]?
  public private(set) var isLoading = false
  public private(set) var isAdding = false
  /// Passkeys with a rename or a removal under way (a row takes one change at a time).
  public private(set) var working: Set<String> = []
  /// Passkeys being renamed, and being removed: the row's button that is working shows it.
  public private(set) var renaming: Set<String> = []
  public private(set) var removing: Set<String> = []
  /// Where VoiceOver focus goes after a removal: the next passkey, else the list's heading (owner,
  /// 4 Dec 2026; UX audit, 9 Dec 2026: it went back to the top).
  public private(set) var focusAfterRemove: FocusRequest<RemovalFocus<String>>?
  public private(set) var error: String?
  /// Bumped after each successful write (the view's success haptic).
  public private(set) var writes = 0
  public let isDemo: Bool

  private let account: PasskeyAccount

  public init(account: PasskeyAccount, isDemo: Bool) {
    self.account = account
    self.isDemo = isDemo
  }

  public static let intro = "Sign in with Face ID, Touch ID or a security key. No email needed."
  /// The list's heading: where VoiceOver focus goes when the last passkey in it is removed (proposed).
  public static let heading = "Your passkeys"
  public static let removeTitle = "Remove this passkey?"
  public static let removeMessage = "You can still sign in with an email link, and add the passkey again later."

  /// The demo refuses new passkeys (they would sign strangers into it).
  public var canAdd: Bool { !isDemo }
  public var demoNote: String? { isDemo && (items?.isEmpty ?? false) ? "Not available in the demo." : nil }

  public static func name(_ passkey: PasskeyInfo) -> String {
    let name = passkey.friendlyName?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    return name.isEmpty ? "Passkey" : name
  }

  /// "Added 3 Dec, last used today".
  public static func detail(_ passkey: PasskeyInfo, dates: SettingsDates) -> String {
    var line = "Added \(day(passkey.createdAt, dates: dates))"
    if let used = passkey.lastUsedAt { line += ", last used \(day(used, dates: dates))" }
    return line
  }

  /// GoTrue's timestamps are ISO 8601 with or without fractions; an unreadable one shows its date.
  static func day(_ stamp: String, dates: SettingsDates) -> String {
    let parsed =
      (try? Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse(stamp))
      ?? (try? Date.ISO8601FormatStyle().parse(stamp))
    return parsed.map(dates.day) ?? String(stamp.prefix(10))
  }

  public func load() async {
    guard !isLoading else { return }
    isLoading = true
    defer { isLoading = false }
    do {
      items = try await account.list()
      error = nil
    } catch {
      self.error = Self.message(error)
    }
  }

  /// Rename (an empty or over-long name is refused before any request).
  @discardableResult
  public func rename(_ passkey: PasskeyInfo, to name: String) async -> Bool {
    guard !working.contains(passkey.id) else { return false }
    renaming.insert(passkey.id)
    defer { renaming.remove(passkey.id) }
    return await write(passkey.id) { () throws(AuthError) in
      let renamed = try await self.account.rename(id: passkey.id, to: name)
      self.items = self.items?.map { $0.id == renamed.id ? renamed : $0 }
    }
  }

  @discardableResult
  public func remove(_ passkey: PasskeyInfo) async -> Bool {
    guard !working.contains(passkey.id) else { return false }
    removing.insert(passkey.id)
    defer { removing.remove(passkey.id) }
    return await write(passkey.id) { () throws(AuthError) in
      try await self.account.delete(id: passkey.id)
      let ids = self.items?.map(\.id) ?? []
      self.focusAfterRemove = FocusRequest(.after(removing: passkey.id, from: ids), serial: self.writes + 1)
      self.items?.removeAll { $0.id == passkey.id }
    }
  }

  /// "Add a passkey": the system sheet through `present`; cancelling stays quiet.
  public func add(present: PasskeyAccount.PresentRegistration) async {
    guard !isAdding, canAdd else { return }
    isAdding = true
    defer { isAdding = false }
    error = nil
    do {
      let added = try await account.add(present: present)
      items = (items ?? []) + [added]
      writes += 1
    } catch {
      self.error = Self.message(error)
    }
  }

  private func write(_ id: String, _ body: () async throws(AuthError) -> Void) async -> Bool {
    guard !working.contains(id) else { return false }
    working.insert(id)
    defer { working.remove(id) }
    error = nil
    do {
      try await body()
      writes += 1
      return true
    } catch {
      self.error = Self.message(error)
      return false
    }
  }

  /// Account calls say "Sign in again" on a 401; a cancelled sheet says nothing.
  static func message(_ error: AuthError) -> String? {
    switch error {
    case .server, .invalidResponse: "That did not work. Try again."
    default: error.message
    }
  }
}
