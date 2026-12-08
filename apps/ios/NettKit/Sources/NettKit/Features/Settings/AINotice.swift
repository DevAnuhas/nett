import Foundation
import Observation

/// The one-time AI notice (docs/ai.md §8, proposed): for someone whose switch is on but whose consent
/// doesn't count (`aiConsented`, the server's verdict), it shows "How Nett uses AI" once, with
/// "Agree and turn on" and "Not now".
///
/// It shows only when this build has the server's current disclosure (an older build can't offer to
/// agree, and Settings asks for an update instead), and never in the demo.
///
/// "Not now" is remembered on this iPhone, per person and per disclosure version: the notice never
/// nags, and a new version shows it again. Someone on the web and the iPhone sees it once on each
/// (once across devices would need a server field; an owner row names that alternative).
@MainActor
@Observable
public final class AINoticeModel {
  /// The disclosure sheet's model while the notice is up (Agree and Not now go through it).
  public private(set) var sheet: AISettingsModel?
  public let session: SessionIdentity?

  private let api: any NettAPI
  private let preferences: Preferences
  private var owner: String?

  public init(api: any NettAPI, preferences: Preferences, session: SessionIdentity? = nil) {
    self.api = api
    self.preferences = preferences
    self.session = session
  }

  /// Whether the notice is due for these fields: on, not counted, this build's text current, not the
  /// demo, and not dismissed for this version. Pure.
  public static func isDue(_ fields: AIProfileFields?, isDemo: Bool, dismissedVersion: String?) -> Bool {
    guard let fields, !isDemo, fields.aiEnabled, !fields.aiConsented,
      AIDisclosure.current.permitsAgreement(with: fields.aiDisclosureVersion)
    else {
      return false
    }
    return dismissedVersion != fields.aiDisclosureVersion
  }

  public var isPresented: Bool { sheet?.isDisclosing == true }

  /// The notice waits while anything else has the screen: the splash, the lock (the notice would
  /// sit under the privacy cover), a link still waiting to open (the link wins), the passkey offer
  /// or another sheet. Pure.
  public static func isBlocked(
    isSplashShowing: Bool, isLocked: Bool, hasPendingLink: Bool, isPasskeyOfferShown: Bool, isSheetOpen: Bool
  ) -> Bool {
    isSplashShowing || isLocked || hasPendingLink || isPasskeyOfferShown || isSheetOpen
  }

  /// "Read and agree" (Something else): the same disclosure, opened by the person whatever was
  /// dismissed, when this build can show it to agree to. "Not now" there is remembered as the
  /// notice's, so the same disclosure isn't shown twice in a row.
  public func open(_ profile: ProfileView) {
    guard sheet == nil, let fields = profile.aiFields, !profile.isDemo, !fields.aiConsented,
      AIDisclosure.current.permitsAgreement(with: fields.aiDisclosureVersion)
    else { return }
    present(fields, for: profile)
  }

  /// Shows the notice when it's due for `profile` (never twice at once, never while something else
  /// is up: `blocked`, the splash or another sheet).
  public func check(_ profile: ProfileView?, blocked: Bool) {
    guard sheet == nil, !blocked, let profile, let fields = profile.aiFields,
      Self.isDue(
        fields, isDemo: profile.isDemo,
        dismissedVersion: preferences.value(PreferenceKeys.aiNoticeDismissed(userId: profile.userId)))
    else { return }
    present(fields, for: profile)
  }

  private func present(_ fields: AIProfileFields, for profile: ProfileView) {
    guard session == nil || session?.userId == profile.userId else { return }
    owner = profile.userId
    let model = AISettingsModel(api: api, fields: fields, isDemo: profile.isDemo, session: session)
    model.showDisclosure()
    sheet = model
  }

  /// The sheet closed: after Agree (nothing to remember), or "Not now" or a swipe (remembered for this
  /// person, so it isn't shown again). What is remembered is the version the notice showed, this
  /// build's: a lost Agree's read again may name a newer one this build can't show, and that one's
  /// notice must still come once the app can show it.
  public func closed(userId: String?) {
    if let userId, userId == owner, sheet?.needsAgreement == true {
      preferences.set(AIDisclosure.current.version, for: PreferenceKeys.aiNoticeDismissed(userId: userId))
    }
    self.sheet = nil
    owner = nil
  }
}
