import Foundation
import Observation

/// The four setup steps, in the web's order and with its titles (apps/web/src/lib/onboarding/
/// steps.ts), except that "Connect your iPhone" is "Connect this iPhone": on the phone it means the
/// native Save to nett action, not the v3 Shortcut (DECISIONS D14 a, proposed).
public enum OnboardingStep: String, Codable, CaseIterable, Sendable, Identifiable {
  case accounts
  case textCapture
  case importStatement
  case agent

  public var id: String { rawValue }

  public var title: String {
    switch self {
    case .accounts: "Add your accounts"
    case .textCapture: "Connect this iPhone"
    case .importStatement: "Import a statement"
    case .agent: "Connect your agent"
    }
  }

  /// The stepper's short word (the web's phone labels).
  public var short: String {
    switch self {
    case .accounts: "Accounts"
    case .textCapture: "SMS"
    case .importStatement: "Statement"
    case .agent: "Agent"
    }
  }

  /// The web's intro, in the phone's words where the phone does it differently.
  public var intro: String {
    switch self {
    case .accounts:
      "Add each bank account and credit card you want Nett to follow. Cash is already here. The card ending matches SMS; the account number matches statements."
    case .textCapture:
      "Save to Nett sends each bank alert from this iPhone the moment it arrives, so spending shows up within seconds."
    case .importStatement:
      "Download a statement from internet banking and import it here. Nett checks every row and verifies the balance to the cent."
    case .agent:
      // Draft for the owner (docs/ai.md §8: phase C replaces "no AI of its own"; the web uses the same words).
      "Your own AI agent can read your ledger and answer questions through Nett’s MCP server. Nett’s built-in AI is separate: it files payments it’s sure of and asks you about the rest."
    }
  }

  /// The server's done flag for this step (`ProfileView.onboarding`).
  func isDone(on server: SetupSteps) -> Bool {
    switch self {
    case .accounts: server.accountsDone
    case .textCapture: server.shortcutDone
    case .importStatement: server.firstImportDone
    case .agent: server.agentDone
    }
  }

  /// This step's flag in a `PATCH /v1/me` `onboarding`.
  func set(_ value: Bool, in patch: inout OnboardingPatch) {
    switch self {
    case .accounts: patch.accountsDone = value
    case .textCapture: patch.shortcutDone = value
    case .importStatement: patch.firstImportDone = value
    case .agent: patch.agentDone = value
    }
  }

  public var next: OnboardingStep? {
    let all = Self.allCases
    guard let index = all.firstIndex(of: self), index + 1 < all.count else { return nil }
    return all[index + 1]
  }
}

/// Setup progress this iPhone has that the server may not have yet. Continue and "Finish setup
/// later" are written to the server (`PATCH /v1/me` `onboarding`, and on the first step the first
/// day Nett counts), so setup finished on the phone is finished on the web; they are kept here too,
/// per account, only until the server has them (offline, they are sent again with the next profile
/// read).
public struct OnboardingLocalState: Codable, Equatable, Sendable {
  public var continued: Set<OnboardingStep>
  public var dismissed: Bool
  /// The first day Nett counts that the first step's Continue saved (the first of that month), while
  /// the server has no day yet. Absent in what older builds stored.
  public var trackFrom: String?

  public init(continued: Set<OnboardingStep> = [], dismissed: Bool = false, trackFrom: String? = nil) {
    self.continued = continued
    self.dismissed = dismissed
    self.trackFrom = trackFrom
  }

  /// The patch that gives the server what only this iPhone has; nil when it has it all.
  public func patch(against server: OnboardingState) -> OnboardingPatch? {
    var patch = OnboardingPatch()
    for step in OnboardingStep.allCases where continued.contains(step) && !step.isDone(on: server.continued) {
      step.set(true, in: &patch)
    }
    if dismissed, !server.dismissed { patch.dismissed = true }
    return patch.isEmpty ? nil : patch
  }

  /// What is still only here once the server reports `server`.
  public func remaining(after server: OnboardingState) -> OnboardingLocalState {
    OnboardingLocalState(
      continued: continued.filter { !$0.isDone(on: server.continued) }, dismissed: dismissed && !server.dismissed,
      trackFrom: trackFrom)
  }

  /// The `PATCH /v1/me` that gives the server what only this iPhone has, the first day included
  /// while the server has none; nil when it has it all.
  public func profilePatch(against profile: ProfileView) -> ProfilePatch? {
    let flags = patch(against: profile.onboarding)
    let day = profile.trackFrom == nil ? trackFrom : nil
    guard flags != nil || day != nil else { return nil }
    return ProfilePatch(trackFrom: day, onboarding: flags)
  }

  /// What is still only here once the server reports `profile`: a first day is kept only while the
  /// server has none.
  public func remaining(after profile: ProfileView) -> OnboardingLocalState {
    var rest = remaining(after: profile.onboarding)
    if profile.trackFrom != nil { rest.trackFrom = nil }
    return rest
  }
}

/// Server flags and local progress together. Pure: every rule is a test.
public struct OnboardingProgress: Equatable, Sendable {
  public var server: OnboardingState
  public var local: OnboardingLocalState

  public init(server: OnboardingState, local: OnboardingLocalState) {
    self.server = server
    self.local = local
  }

  /// Done: the server says so (continued, or its thing exists, D-034), or Continue was tapped here.
  public func isDone(_ step: OnboardingStep) -> Bool {
    step.isDone(on: server.steps) || local.continued.contains(step)
  }

  /// Where setup resumes: the first step not continued past (on the server or here), else the
  /// first. Resumes from Continue, not from what exists, as on the web.
  public var currentStep: OnboardingStep {
    OnboardingStep.allCases.first { !$0.isDone(on: server.continued) && !local.continued.contains($0) }
      ?? .accounts
  }

  public var doneCount: Int { OnboardingStep.allCases.filter(isDone).count }

  /// The web's `offerOnboarding`: never in the demo, not once dismissed (there or here), and only
  /// while a step is left.
  public func shouldOffer(isDemo: Bool) -> Bool {
    !isDemo && !server.dismissed && !local.dismissed && OnboardingStep.allCases.contains { !isDone($0) }
  }
}

/// The setup flow: which step shows, Continue, Skip, Finish, Finish setup later. Each choice moves
/// on at once and is written to the server (`write`); the local copy covers a failed write.
///
/// The first step also sets the first day Nett counts, as the web's does: its picker saves a day
/// on its own (`TrackFromModel`), and Continue or "Finish setup later" there saves the first of this
/// month when no day is set yet (the web's `OnboardingFooter` `trackFromDefault`).
@MainActor
@Observable
public final class OnboardingModel {
  /// `PATCH /v1/me` with `onboarding` and, on the first step, `trackFrom` (the app's
  /// `api.updateMe`); nil in previews.
  public typealias WriteFlags = @Sendable (ProfilePatch) async throws -> ProfileView

  public private(set) var step: OnboardingStep
  public private(set) var progress: OnboardingProgress
  /// Set when the owner leaves setup (Finish or later): the shell shows the tabs.
  public private(set) var isFinished = false
  /// The first day Nett counts, as the server has it (nil: none chosen yet).
  public private(set) var trackFrom: String?
  /// Today in the owner's time zone.
  public let today: LocalDate

  private let preferences: Preferences
  private let userId: String
  private let write: WriteFlags?
  private let canSave: @MainActor () -> Bool

  public init(
    profile: ProfileView, preferences: Preferences, now: Date = Date(), write: WriteFlags? = nil,
    canSave: @escaping @MainActor () -> Bool = { true }
  ) {
    self.preferences = preferences
    self.write = write
    self.canSave = canSave
    userId = profile.userId
    trackFrom = profile.trackFrom
    today = LocalDate(containing: now, in: TimeZone(identifier: profile.timeZone) ?? .current)
    let local = preferences.value(PreferenceKeys.onboarding(userId: profile.userId)) ?? OnboardingLocalState()
    let progress = OnboardingProgress(server: profile.onboarding, local: local)
    self.progress = progress
    step = progress.currentStep
  }

  /// What leaving the first step saves as the first day Nett counts: the first of this month, while
  /// no day is set (nil on the other steps, as on the web).
  public var trackFromToSave: String? {
    step == .accounts && trackFrom == nil ? today.firstOfMonth.description : nil
  }

  public var stepNumber: Int { (OnboardingStep.allCases.firstIndex(of: step) ?? 0) + 1 }
  public var stepCount: Int { OnboardingStep.allCases.count }
  public var isLastStep: Bool { step.next == nil }

  /// "Set up nett · Step 2 of 4".
  public var eyebrow: String { "Set up Nett · Step \(stepNumber) of \(stepCount)" }

  public func isDone(_ step: OnboardingStep) -> Bool { progress.isDone(step) }

  /// Any step can be opened from the stepper.
  public func select(_ step: OnboardingStep) {
    self.step = step
  }

  /// Marks this step done and moves on; on the last step, Finish leaves setup. Written to the
  /// server after moving on.
  public func continueStep() async {
    let start = trackFromToSave
    var local = progress.local
    local.continued.insert(step)
    if let start { local.trackFrom = start }
    var patch = OnboardingPatch()
    step.set(true, in: &patch)
    if let next = step.next {
      save(local)
      step = next
    } else {
      // Finish: setup was seen to the end, so it does not come back on its own for skipped steps
      // (Settings offers it again while a step is left).
      local.dismissed = true
      patch.dismissed = true
      save(local)
      isFinished = true
    }
    await send(ProfilePatch(trackFrom: start, onboarding: patch))
  }

  /// Moves on without marking the step done.
  public func skipStep() {
    if let next = step.next { step = next }
  }

  /// "Finish setup later": leaves setup, here and on the web, until Settings opens it again.
  public func finishLater() async {
    let start = trackFromToSave
    var local = progress.local
    local.dismissed = true
    if let start { local.trackFrom = start }
    save(local)
    isFinished = true
    await send(ProfilePatch(trackFrom: start, onboarding: OnboardingPatch(dismissed: true)))
  }

  /// The profile came back from the server (after a pull, a write or a step that created
  /// something): what the server now has is no longer kept here.
  public func update(server: OnboardingState) {
    save(progress.local.remaining(after: server), server: server)
  }

  /// A fresher profile: its setup flags and its first day (the first step's picker saved one, or
  /// Continue did).
  public func update(profile: ProfileView) {
    guard profile.userId == userId else { return }
    trackFrom = profile.trackFrom
    save(progress.local.remaining(after: profile), server: profile.onboarding)
  }

  private func send(_ patch: ProfilePatch) async {
    guard canSave(), let write else { return }
    // A failed write keeps the local copy: the gate sends it again with the next profile read.
    guard let profile = try? await write(patch) else { return }
    update(profile: profile)
  }

  private func save(_ local: OnboardingLocalState, server: OnboardingState? = nil) {
    guard canSave() else { return }
    progress = OnboardingProgress(server: server ?? progress.server, local: local)
    preferences.set(local, for: PreferenceKeys.onboarding(userId: userId))
  }

  /// Settings → "Finish setting up nett": setup shows again, here and on the web.
  public static func reopen(userId: String, preferences: Preferences) {
    var local = preferences.value(PreferenceKeys.onboarding(userId: userId)) ?? OnboardingLocalState()
    local.dismissed = false
    preferences.set(local, for: PreferenceKeys.onboarding(userId: userId))
  }

  /// The progress for a profile as this iPhone sees it (the shell's gate and Settings ask this).
  public static func progress(for profile: ProfileView, preferences: Preferences) -> OnboardingProgress {
    OnboardingProgress(
      server: profile.onboarding,
      local: preferences.value(PreferenceKeys.onboarding(userId: profile.userId)) ?? OnboardingLocalState())
  }
}
