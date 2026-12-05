import Foundation
import Observation

/// Settings › AI (docs/ai.md §8, D-117): the person's switch and the disclosure. AI is on by default
/// but runs only once the person has agreed to the current disclosure, so turning it on shows the
/// disclosure first whenever they haven't, and "Agree and turn on" records the version shown. The
/// disclosure can be read at any time. Turning AI off needs no agreement. The demo workspace never
/// runs AI (interim, §8), so there the switch can't be changed. Shown only once the app API sends the
/// switch (`ProfileView.aiFields`). Draft words for the owner (docs/ios/DECISIONS-FOR-OWNER.md,
/// "Proposed in the build").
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
  public static let demoNote = "AI is off in the demo."
  public static let agreedLabel = "You agreed"
  public static let unavailable = "AI settings aren’t available yet."

  /// When the person agreed to the current disclosure ("today", "3 Dec"): nil when they haven't, or
  /// agreed to an older version.
  public static func agreedDay(_ consent: AIConsent?, dates: SettingsDates) -> String? {
    guard let consent, consent.version == AIDisclosure.current.version, let at = Instant.parse(consent.at) else {
      return nil
    }
    return dates.day(at)
  }

  /// The Settings row's value: what the switch means for this person now.
  public enum Status: String, Sendable {
    case on = "On"
    case off = "Off"
    /// The switch is on, but they haven't agreed to the current disclosure.
    case needsAgreement = "Off until you agree"
    case demo = "Off in the demo"
  }

  public static func status(_ fields: AIProfileFields, isDemo: Bool) -> Status {
    if isDemo { return .demo }
    if !fields.aiEnabled { return .off }
    return fields.needsDisclosure(current: AIDisclosure.current.version) ? .needsAgreement : .on
  }

  public private(set) var aiEnabled: Bool
  public private(set) var consent: AIConsent?
  public private(set) var phase: Phase = .idle
  /// Why the last change didn't save, in words.
  public private(set) var problem: String?
  /// Bumped after each saved change (the view's success haptic).
  public private(set) var saves = 0
  public let isDemo: Bool

  private let api: any NettAPI

  public init(api: any NettAPI, fields: AIProfileFields, isDemo: Bool) {
    self.api = api
    aiEnabled = fields.aiEnabled
    consent = fields.aiConsent
    self.isDemo = isDemo
  }

  public var fields: AIProfileFields { AIProfileFields(aiEnabled: aiEnabled, aiConsent: consent) }

  public var status: Status { Self.status(fields, isDemo: isDemo) }

  /// The person hasn't agreed to the current disclosure: AI doesn't run for them yet.
  public var needsDisclosure: Bool { fields.needsDisclosure(current: AIDisclosure.current.version) }

  /// AI runs for this person: not the demo, on, and agreed to the current disclosure.
  public var isRunning: Bool { !isDemo && aiEnabled && !needsDisclosure }

  /// What the switch shows: the person's own setting (never on in the demo). On but not agreed
  /// shows on, with `needsAgreement` saying AI stays off until they agree, so Off can always be
  /// sent, whatever this build makes of the consent.
  public var switchIsOn: Bool { !isDemo && aiEnabled }

  /// "You agreed: today": when the person agreed to this disclosure; never in the demo.
  public func agreedDay(dates: SettingsDates) -> String? {
    isDemo ? nil : Self.agreedDay(consent, dates: dates)
  }

  public var isSaving: Bool { phase == .saving || phase == .agreeing }

  public var isAgreeing: Bool { phase == .agreeing }

  /// The disclosure sheet is up (agreeing included: it closes only once Agree has saved).
  public var isDisclosing: Bool { phase == .disclosing || phase == .agreeing }

  /// The switch can be moved (never in the demo, never mid-save).
  public var canChange: Bool { !isDemo && phase == .idle }

  /// The disclosure sheet offers Agree: the person hasn't agreed to this version, and can.
  public var offersAgree: Bool { needsDisclosure && !isDemo }

  /// Replaces what is shown with the profile the shell has now (a pull to refresh, another device).
  /// Never mid-change.
  public func replace(with fields: AIProfileFields) {
    guard phase == .idle else { return }
    aiEnabled = fields.aiEnabled
    consent = fields.aiConsent
  }

  /// The switch moved. Turning it on without agreement to the current disclosure shows the
  /// disclosure (nothing is saved until Agree); turning it off, or on once agreed, saves at once.
  /// Returns the saved profile.
  public func setEnabled(_ on: Bool) async -> ProfileView? {
    guard canChange, on != switchIsOn else { return nil }
    if on, needsDisclosure {
      showDisclosure()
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

  /// "Agree and turn on": records the version shown and turns AI on, in one change. A refusal keeps
  /// the sheet open with the reason.
  public func agree() async -> ProfileView? {
    guard phase == .disclosing, offersAgree else { return nil }
    return await save(
      ProfilePatch(aiEnabled: true, aiConsent: .init(version: AIDisclosure.current.version)), while: .agreeing,
      otherwise: .disclosing)
  }

  /// "Not now" or "Done", or the sheet swiped away: nothing changes. Not while Agree is saving.
  public func closeDisclosure() {
    guard phase == .disclosing else { return }
    phase = .idle
  }

  /// Saves `patch` in phase `saving`. Saved: back to idle (the sheet closes). Refused: back to
  /// `otherwise` (the sheet stays up after a failed Agree) with the reason. Lost (it may have been
  /// saved): the profile is read again and shown as the server has it, and returned for the shell;
  /// an Agree that did land closes the sheet.
  private func save(_ patch: ProfilePatch, while saving: Phase, otherwise: Phase) async -> ProfileView? {
    problem = nil
    phase = saving
    do {
      let saved = try await api.updateMe(patch)
      phase = .idle
      show(saved)
      saves += 1
      return saved
    } catch {
      problem = APIError.userMessage(for: error)
      guard QuestionsModel.apiError(error).mightHaveBeenApplied, let fresh = try? await api.me() else {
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

  /// The server's word on the switch and consent. A profile without them confirms nothing, so
  /// nothing moves.
  private func show(_ profile: ProfileView) {
    guard let fresh = profile.aiFields else { return }
    aiEnabled = fresh.aiEnabled
    consent = fresh.aiConsent
  }
}
