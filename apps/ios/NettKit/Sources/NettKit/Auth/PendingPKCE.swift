import Foundation

/// The PKCE verifier of an email link on its way (docs/ios/ARCHITECTURE.md §3.2): kept in memory
/// and in the Keychain (the app may be closed while the person is in Mail) for 15 minutes.
public struct PendingPKCE: Codable, Sendable, Equatable, CustomStringConvertible,
  CustomDebugStringConvertible
{
  public var verifier: String
  public var email: String
  public var createdAt: Date

  public init(verifier: String, email: String, createdAt: Date) {
    self.verifier = verifier
    self.email = email
    self.createdAt = createdAt
  }

  public var description: String { "PendingPKCE(createdAt: \(createdAt), verifier: <redacted>)" }
  public var debugDescription: String { description }
}

/// One pending PKCE sign-in at a time. Asking again for the same address within its lifetime
/// reuses the verifier (so the first and the second email both work); a link that comes back
/// completes it once.
public actor PendingPKCEStore {
  /// How long an email link stays usable (the hosted mailer's 15 minutes).
  public static let lifetime: TimeInterval = 15 * 60
  /// Clock skew tolerated for a pending created "in the future" (the clock moved back).
  static let skew: TimeInterval = 60

  private let keychain: any KeychainStore
  private let account: String
  private let now: @Sendable () -> Date
  private var memory: PendingPKCE?

  public init(
    keychain: any KeychainStore, account: String = KeychainItems.pendingPKCEAccount,
    now: @escaping @Sendable () -> Date = { Date() }
  ) {
    self.keychain = keychain
    self.account = account
    self.now = now
  }

  /// The pair to send for `email`: the pending one when it is for the same address and still
  /// valid, otherwise nil (the client makes a fresh pair).
  public func reusable(for email: String) -> PKCE? {
    guard let pending = valid(), Self.sameAddress(pending.email, email) else { return nil }
    return PKCE(verifier: pending.verifier)
  }

  /// Remembers a sent PKCE link. Memory always; the Keychain copy is best effort (if it fails the
  /// link still works while the app stays open).
  public func save(_ request: EmailLinkRequest) {
    guard let pkce = request.pkce else { return }
    let pending = PendingPKCE(verifier: pkce.verifier, email: request.email, createdAt: now())
    memory = pending
    if let data = try? JSONEncoder().encode(pending) {
      try? keychain.set(data, for: account)
    }
  }

  /// The pending sign-in a returning code belongs to, or `linkFromAnotherDevice` when there is
  /// none (or it expired: an expired one is removed).
  public func current() throws(AuthError) -> PendingPKCE {
    guard let pending = valid() else { throw .linkFromAnotherDevice }
    return pending
  }

  /// Done with it: a completed sign-in, or sign-out.
  public func clear() {
    memory = nil
    try? keychain.remove(account)
  }

  private func valid() -> PendingPKCE? {
    let pending = memory ?? load()
    guard let pending else { return nil }
    let age = now().timeIntervalSince(pending.createdAt)
    guard age >= -Self.skew, age <= Self.lifetime else {
      clear()
      return nil
    }
    memory = pending
    return pending
  }

  private func load() -> PendingPKCE? {
    guard let data = try? keychain.data(for: account) else { return nil }
    guard let pending = try? JSONDecoder().decode(PendingPKCE.self, from: data) else {
      try? keychain.remove(account)  // unreadable: never use it, never keep it
      return nil
    }
    return pending
  }

  static func sameAddress(_ a: String, _ b: String) -> Bool {
    a.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
      == b.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
  }
}
