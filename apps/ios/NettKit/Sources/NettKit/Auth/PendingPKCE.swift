import Foundation

/// A sign-in email on its way (docs/ios/ARCHITECTURE.md §3.2): the address it went to, when, and its
/// PKCE verifier. Kept in memory and in the Keychain (the app may be closed while the person is in
/// Mail) for 15 minutes. A link that comes back, of either shape, is only completed against it, and
/// only when the session it gives is for the same address.
public struct PendingPKCE: Codable, Sendable, Equatable, CustomStringConvertible,
  CustomDebugStringConvertible
{
  /// Always set by this build. Optional so an item an earlier build kept without one still decodes:
  /// a `nett://auth/callback?code=…` link against it is refused (`linkFromAnotherDevice`).
  public var verifier: String?
  public var email: String
  public var createdAt: Date

  public init(verifier: String?, email: String, createdAt: Date) {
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
  /// The last pending sign-in ran out of time while this store was looking (and was removed then):
  /// a link for it is expired, not one from another iPhone. Reset by the next send or by `clear`.
  private var lapsed = false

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
    guard let pending = valid(), Self.sameAddress(pending.email, email), let verifier = pending.verifier
    else { return nil }
    return PKCE(verifier: verifier)
  }

  /// Remembers a sent email. Memory always; the Keychain copy is best effort (if it fails the link
  /// still works while the app stays open).
  public func save(_ request: EmailSignInRequest) {
    let pending = PendingPKCE(verifier: request.pkce.verifier, email: request.email, createdAt: now())
    memory = pending
    lapsed = false
    if let data = try? JSONEncoder().encode(pending) {
      try? keychain.set(data, for: account)
    }
  }

  /// The pending sign-in a returning link belongs to. Throws `linkExpired` when it ran out of time
  /// (15 minutes, or a clock moved far back; it is removed then), and `linkFromAnotherDevice` when
  /// this iPhone has none.
  public func current() throws(AuthError) -> PendingPKCE {
    if let pending = valid() { return pending }
    throw lapsed ? AuthError.linkExpired : AuthError.linkFromAnotherDevice
  }

  /// The pending sign-in while it is still in time, or nil: what "Check your email" shows again
  /// after a relaunch.
  public func active() -> PendingPKCE? {
    valid()
  }

  /// Done with it: a completed sign-in, or sign-out.
  public func clear() {
    memory = nil
    lapsed = false
    try? keychain.remove(account)
  }

  /// A sign-out can only remove the message that was pending when its cleanup began.
  func clear(ifMatching pending: PendingPKCE) {
    if valid() == pending { clear() }
  }

  private func valid() -> PendingPKCE? {
    let pending = memory ?? load()
    guard let pending else { return nil }
    let age = now().timeIntervalSince(pending.createdAt)
    guard age >= -Self.skew, age <= Self.lifetime else {
      clear()
      lapsed = true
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
