import Foundation
import Observation

/// "Sign in faster next time: add a passkey", once, after an email sign-in (§3.1), as on the web
/// (apps/web/src/components/auth/passkey-prompt.tsx, lib/auth/passkey-offer.ts). Pure rules.
public enum PasskeyOfferPolicy {
  public static let notNowDays = 30
  public static let title = "Sign in faster next time: add a passkey"
  public static let body = "Use Face ID, Touch ID or your device lock instead of waiting for an email."

  /// What "Not now" stores: 30 days from now.
  public static func notNowUntil(_ now: Date) -> Date {
    now.addingTimeInterval(TimeInterval(notNowDays) * 86_400)
  }

  /// Only right after an email sign-in, never in the demo, on a phone that can make one, and not
  /// while "Not now" holds.
  public static func shouldOffer(
    afterEmailSignIn: Bool, isDemo: Bool, canMakePasskeys: Bool, notNowUntil: Date?, now: Date
  ) -> Bool {
    guard afterEmailSignIn, !isDemo, canMakePasskeys else { return false }
    guard let notNowUntil else { return true }
    return notNowUntil <= now
  }
}

@MainActor
@Observable
public final class PasskeyOfferModel {
  public enum Phase: Equatable, Sendable {
    case hidden
    case offer
    case adding
    case added
    /// The sheet or GoTrue refused: said in the card, which stays.
    case failed(String)
  }

  public private(set) var phase: Phase = .hidden

  private let account: PasskeyAccount
  private let preferences: Preferences
  private let now: @Sendable () -> Date

  public init(account: PasskeyAccount, preferences: Preferences, now: @escaping @Sendable () -> Date = { Date() }) {
    self.account = account
    self.preferences = preferences
    self.now = now
  }

  public var isPresented: Bool {
    switch phase {
    case .hidden: false
    case .offer, .adding, .added, .failed: true
    }
  }

  /// Called once the profile is known after an email sign-in.
  public func evaluate(afterEmailSignIn: Bool, isDemo: Bool, canMakePasskeys: Bool) {
    let show = PasskeyOfferPolicy.shouldOffer(
      afterEmailSignIn: afterEmailSignIn, isDemo: isDemo, canMakePasskeys: canMakePasskeys,
      notNowUntil: preferences.value(PreferenceKeys.passkeyOfferNotNowUntil), now: now())
    phase = show ? .offer : .hidden
  }

  /// "Add a passkey". Cancelling the sheet goes back to the offer, quietly.
  public func add(present: PasskeyAccount.PresentRegistration) async {
    guard phase != .adding else { return }
    phase = .adding
    do {
      _ = try await account.add(present: present)
      phase = .added
    } catch .passkeyCancelled {
      phase = .offer
    } catch .cancelled {
      phase = .offer
    } catch {
      phase = .failed(Self.failure(error))
    }
  }

  /// "Not now": remembered on this iPhone for 30 days.
  public func notNow() {
    preferences.set(PasskeyOfferPolicy.notNowUntil(now()), for: PreferenceKeys.passkeyOfferNotNowUntil)
    phase = .hidden
  }

  /// Signed out: gone without remembering anything.
  public func hide() {
    phase = .hidden
  }

  /// "Done" after it was added, or the sheet swiped away.
  public func close() {
    if phase == .offer || phase.isFailure { notNow() } else { phase = .hidden }
  }

  /// The web's words when it did not work, unless the error says something more useful.
  static func failure(_ error: AuthError) -> String {
    switch error {
    case .passkeyAlreadyAdded, .passkeyUnavailable, .offline:
      error.message ?? "That passkey was not added. Try again, or add one later in Settings."
    default:
      "That passkey was not added. Try again, or add one later in Settings."
    }
  }
}

extension PasskeyOfferModel.Phase {
  var isFailure: Bool {
    if case .failed = self { return true }
    return false
  }
}
