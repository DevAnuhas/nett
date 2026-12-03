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
      "Add each bank account and credit card you want nett to follow. Cash is already here. The card ending matches SMS; the account number matches statements."
    case .textCapture:
      "Save to nett sends each bank alert from this iPhone the moment it arrives, so spending shows up within seconds."
    case .importStatement:
      "Download a statement from internet banking and import it here. nett checks every row and verifies the balance to the cent."
    case .agent:
      "nett has no AI of its own. Your agent reads your ledger and answers questions through nett’s MCP server."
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
/// later" are written to the server (`PATCH /v1/me` `onboarding`), so setup finished on the phone
/// is finished on the web; they are kept here too, per account, only until the server has them
/// (offline, they are sent again with the next profile read).
public struct OnboardingLocalState: Codable, Equatable, Sendable {
  public var continued: Set<OnboardingStep>
  public var dismissed: Bool

  public init(continued: Set<OnboardingStep> = [], dismissed: Bool = false) {
    self.continued = continued
    self.dismissed = dismissed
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
      continued: continued.filter { !$0.isDone(on: server.continued) }, dismissed: dismissed && !server.dismissed)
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
@MainActor
@Observable
public final class OnboardingModel {
  /// `PATCH /v1/me` with `onboarding` (the app's `api.updateMe`); nil in previews.
  public typealias WriteFlags = @Sendable (OnboardingPatch) async throws -> ProfileView

  public private(set) var step: OnboardingStep
  public private(set) var progress: OnboardingProgress
  /// Set when the owner leaves setup (Finish or later): the shell shows the tabs.
  public private(set) var isFinished = false

  private let preferences: Preferences
  private let userId: String
  private let write: WriteFlags?

  public init(profile: ProfileView, preferences: Preferences, write: WriteFlags? = nil) {
    self.preferences = preferences
    self.write = write
    userId = profile.userId
    let local = preferences.value(PreferenceKeys.onboarding(userId: profile.userId)) ?? OnboardingLocalState()
    let progress = OnboardingProgress(server: profile.onboarding, local: local)
    self.progress = progress
    step = progress.currentStep
  }

  public var stepNumber: Int { (OnboardingStep.allCases.firstIndex(of: step) ?? 0) + 1 }
  public var stepCount: Int { OnboardingStep.allCases.count }
  public var isLastStep: Bool { step.next == nil }

  /// "Set up nett · Step 2 of 4".
  public var eyebrow: String { "Set up nett · Step \(stepNumber) of \(stepCount)" }

  public func isDone(_ step: OnboardingStep) -> Bool { progress.isDone(step) }

  /// Any step can be opened from the stepper.
  public func select(_ step: OnboardingStep) {
    self.step = step
  }

  /// Marks this step done and moves on; on the last step, Finish leaves setup. Written to the
  /// server after moving on.
  public func continueStep() async {
    var local = progress.local
    local.continued.insert(step)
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
    await send(patch)
  }

  /// Moves on without marking the step done.
  public func skipStep() {
    if let next = step.next { step = next }
  }

  /// "Finish setup later": leaves setup, here and on the web, until Settings opens it again.
  public func finishLater() async {
    var local = progress.local
    local.dismissed = true
    save(local)
    isFinished = true
    await send(OnboardingPatch(dismissed: true))
  }

  /// The profile came back from the server (after a pull, a write or a step that created
  /// something): what the server now has is no longer kept here.
  public func update(server: OnboardingState) {
    save(progress.local.remaining(after: server), server: server)
  }

  private func send(_ patch: OnboardingPatch) async {
    guard let write else { return }
    // A failed write keeps the local copy: the gate sends it again with the next profile read.
    guard let profile = try? await write(patch) else { return }
    update(server: profile.onboarding)
  }

  private func save(_ local: OnboardingLocalState, server: OnboardingState? = nil) {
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
