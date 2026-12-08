import Foundation
import Observation

/// Settings › AI (docs/ai.md §8, D-117, D-123): the person's switch and the disclosure. AI is on by
/// default but runs only once their consent counts, by the server's own rule (`aiConsented`), so
/// turning it on shows the disclosure first whenever it doesn't, and "Agree and turn on" records the
/// version shown. A build whose disclosure isn't the server's current one can't show it to agree
/// to: it asks for an update instead. The disclosure can be read at any time. Turning AI off needs
/// no agreement. The demo workspace never runs AI (interim, §8), so there the switch can't be
/// changed. Shown only once the app API sends the fields (`ProfileView.aiFields`). Draft words for
/// the owner (docs/ios/DECISIONS-FOR-OWNER.md, "Proposed in the build").
@MainActor
@Observable
public final class AISettingsModel {
  public enum Phase: Equatable, Sendable {
    case idle
    /// The disclosure sheet: to agree, or only to read once agreed.
    case disclosing
    /// "Agree and turn on" is saving; the sheet stays up until it has.
    case agreeing
    /// The switch is saving.
    case saving
  }

  // MARK: Words (proposed, for the owner)

  /// Settings' section header and this screen's title.
  public static let sectionTitle = "AI"
  /// Settings' row, with `Status` as its value.
  public static let rowLabel = "Use AI"
  /// Under Settings' AI section.
  public static let sectionNote = "What Nett sends to OpenAI, and what it remembers for you."
  public static let switchLabel = "Let Nett use AI"
  public static let switchNote =
    "Nett uses AI to file payments it’s sure of, to suggest answers, and to work out what you write. Off: your rules and answers only, and remembered splits still fill in."
  public static let disclosureLabel = AIDisclosure.current.title
  public static let readAndAgreeLabel = "Read and agree"
  public static let agreeLabel = "Agree and turn on"
  public static let notNowLabel = "Not now"
  public static let doneLabel = "Done"
  public static let needsAgreement = "AI stays off until you agree to how Nett uses it."
  /// This build's disclosure isn't the server's current one: it can't be agreed to here.
  public static let updateNeeded = "Nett has changed how it explains its AI. Update the app to read it and agree."
  /// Over a disclosure this build shows that isn't the server's current one (read-only).
  public static let olderText = "This is an older explanation. Update the app to read the current one."
  public static let demoNote = "AI is off in the demo."
  public static let agreedLabel = "You agreed"
  public static let unavailable = "AI settings aren’t available yet."

  /// The Settings row's value: what the switch means for this person now.
  public enum Status: String, Sendable {
    case on = "On"
    case off = "Off"
    /// The switch is on, but their consent doesn't count (yet).
    case needsAgreement = "Off until you agree"
    case demo = "Off in the demo"
  }

  public static func status(_ fields: AIProfileFields, isDemo: Bool) -> Status {
    if isDemo { return .demo }
    if !fields.aiEnabled { return .off }
    return fields.aiConsented ? .on : .needsAgreement
  }

  /// The switch and consent as the server has them.
  public private(set) var fields: AIProfileFields
  public private(set) var phase: Phase = .idle
  /// Why the last change didn't save, in words.
  public private(set) var problem: String?
  /// Bumped after each saved change (the view's success haptic).
  public private(set) var saves = 0
  public let isDemo: Bool
  public let disclosure: AIDisclosure

  private let api: any NettAPI
  public let session: SessionIdentity?

  public init(
    api: any NettAPI, fields: AIProfileFields, isDemo: Bool, session: SessionIdentity? = nil,
    disclosure: AIDisclosure = .current
  ) {
    self.api = api
    self.fields = fields
    self.isDemo = isDemo
    self.session = session
    self.disclosure = disclosure
  }

  public var aiEnabled: Bool { fields.aiEnabled }

  public var consent: AIConsent? { fields.aiConsent }

  public var status: Status { Self.status(fields, isDemo: isDemo) }

  /// Their consent doesn't count yet (the server's verdict): AI doesn't run for them.
  public var needsAgreement: Bool { !fields.aiConsented }

  /// This build's disclosure is the server's current one.
  public var showsCurrentDisclosure: Bool { fields.showsCurrentDisclosure(builtIn: disclosure.version) }

  /// AI runs for this person: not the demo, on, and their consent counts.
  public var isRunning: Bool { !isDemo && aiEnabled && fields.aiConsented }

  /// What the switch shows: the person's own setting (never on in the demo). On but not agreed
  /// shows on, with `needsAgreement` saying AI stays off until they agree, so Off can always be
  /// sent.
  public var switchIsOn: Bool { !isDemo && aiEnabled }

  /// Agreeing would need a disclosure this build doesn't have: the screen asks for an update.
  public var needsUpdate: Bool { !isDemo && needsAgreement && !showsCurrentDisclosure }

  /// "You agreed: today": when the person agreed, by the server's verdict (a counted consent names
  /// the current disclosure); never in the demo, never when none was recorded.
  public func agreedDay(dates: SettingsDates) -> String? {
    guard !isDemo, fields.aiConsented, let consent, let at = Instant.parse(consent.at) else { return nil }
    return dates.day(at)
  }

  public var isSaving: Bool { phase == .saving || phase == .agreeing }

  public var isAgreeing: Bool { phase == .agreeing }

  /// The disclosure sheet is up (agreeing included: it closes only once Agree has saved).
  public var isDisclosing: Bool { phase == .disclosing || phase == .agreeing }

  /// The switch can be moved (never in the demo, never mid-save).
  public var canChange: Bool { !isDemo && phase == .idle }

  /// Only approved text for the current version can be agreed to.
  public var offersAgree: Bool {
    needsAgreement && !isDemo && disclosure.permitsAgreement(with: fields.aiDisclosureVersion)
  }

  /// Replaces what is shown with the profile the shell has now (a pull to refresh, another device,
  /// the read when the screen appears). Never mid-save; while the disclosure is only open to read
  /// (or to agree), it lands at once, so closing it shows the newest state.
  public func replace(with fields: AIProfileFields) {
    guard phase == .idle || phase == .disclosing else { return }
    self.fields = fields
  }

  /// The switch moved. Turning it on when their consent doesn't count shows the disclosure (nothing
  /// is saved until Agree), or, when this build can't show the current one, says to update; turning
  /// it off, or on once agreed, saves at once. Returns the saved profile.
  public func setEnabled(_ on: Bool) async -> ProfileView? {
    guard canChange, on != switchIsOn else { return nil }
    if on, needsAgreement {
      if offersAgree {
        showDisclosure()
      } else {
        problem = showsCurrentDisclosure ? Self.unavailable : Self.updateNeeded
      }
      return nil
    }
    return await save(ProfilePatch(aiEnabled: on), while: .saving, otherwise: .idle)
  }

  /// "How Nett uses AI" or "Read and agree": the disclosure sheet.
  public func showDisclosure() {
    guard phase == .idle else { return }
    problem = nil
    phase = .disclosing
  }

  /// "Agree and turn on": records the version shown (the server's current one) and turns AI on,
  /// in one change. A refusal keeps the sheet open with the reason.
  public func agree() async -> ProfileView? {
    guard phase == .disclosing, offersAgree else { return nil }
    return await save(
      ProfilePatch(aiEnabled: true, aiConsent: .init(version: disclosure.version)), while: .agreeing,
      otherwise: .disclosing)
  }

  /// "Not now" or "Done", or the sheet swiped away: nothing changes. Not while Agree is saving.
  public func closeDisclosure() {
    guard phase == .disclosing else { return }
    phase = .idle
  }

  /// Saves `patch` in phase `saving`. Saved: back to idle (the sheet closes). A refused switch: back
  /// to `otherwise` with the reason. A refused Agree (the server may have moved on to a newer
  /// disclosure) or a lost answer (it may have been saved): the profile is read again and shown as
  /// the server has it, and returned for the shell; an Agree that did land closes the sheet, and one
  /// that can no longer be offered closes it with the reason.
  private func save(_ patch: ProfilePatch, while saving: Phase, otherwise: Phase) async -> ProfileView? {
    problem = nil
    phase = saving
    do {
      let saved = try await SessionIdentity.$required.withValue(session) { try await api.updateMe(patch) }
      phase = .idle
      show(saved)
      saves += 1
      return saved
    } catch {
      problem = APIError.userMessage(for: error)
      let readAgain = QuestionsModel.apiError(error).mightHaveBeenApplied || saving == .agreeing
      let fresh = readAgain
        ? try? await SessionIdentity.$required.withValue(session) { try await api.me() }
        : nil
      guard let fresh else {
        phase = otherwise
        return nil
      }
      show(fresh)
      // It landed after all: nothing to say. Otherwise the reason stays, with the server's state.
      let landed =
        (patch.aiEnabled.map { $0 == aiEnabled } ?? true) && (patch.aiConsent.map { $0.version == consent?.version } ?? true)
      if landed { problem = nil }
      phase = otherwise == .disclosing && offersAgree ? .disclosing : .idle
      return fresh
    }
  }

  /// The server's word on the fields. A profile without them confirms nothing, so nothing moves.
  private func show(_ profile: ProfileView) {
    guard let fresh = profile.aiFields else { return }
    fields = fresh
  }
}
