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

  private let api: any NettAPI
  private let preferences: Preferences

  public init(api: any NettAPI, preferences: Preferences) {
    self.api = api
    self.preferences = preferences
  }

  /// Whether the notice is due for these fields: on, not counted, this build's text current, not the
  /// demo, and not dismissed for this version. Pure.
  public static func isDue(_ fields: AIProfileFields?, isDemo: Bool, dismissedVersion: String?) -> Bool {
    guard let fields, !isDemo, fields.aiEnabled, !fields.aiConsented, fields.showsCurrentDisclosure() else {
      return false
    }
    return dismissedVersion != fields.aiDisclosureVersion
  }

  public var isPresented: Bool { sheet?.isDisclosing == true }

  /// Shows the notice when it's due for `profile` (never twice at once, never while something else
  /// is up: `blocked`, the splash or another sheet).
  public func check(_ profile: ProfileView?, blocked: Bool) {
    guard sheet == nil, !blocked, let profile, let fields = profile.aiFields,
      Self.isDue(
        fields, isDemo: profile.isDemo,
        dismissedVersion: preferences.value(PreferenceKeys.aiNoticeDismissed(userId: profile.userId)))
    else { return }
    let model = AISettingsModel(api: api, fields: fields, isDemo: profile.isDemo)
    model.showDisclosure()
    sheet = model
  }

  /// The sheet closed: after Agree (nothing to remember), or "Not now" or a swipe (remembered for this
  /// version, for this person, so it isn't shown again).
  public func closed(userId: String) {
    guard let sheet else { return }
    if sheet.needsAgreement {
      preferences.set(sheet.fields.aiDisclosureVersion, for: PreferenceKeys.aiNoticeDismissed(userId: userId))
    }
    self.sheet = nil
  }
}
