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

  public var next: OnboardingStep? {
    let all = Self.allCases
    guard let index = all.firstIndex(of: self), index + 1 < all.count else { return nil }
    return all[index + 1]
  }
}

/// What this iPhone remembers of setup. `PATCH /v1/me` cannot write the onboarding flags
/// (`ProfilePatch` has four fields, none of them onboarding: a contract gap, reported), so
/// Continue and "Finish setup later" are kept here, per account, until the API can take them.
public struct OnboardingLocalState: Codable, Equatable, Sendable {
  public var continued: Set<OnboardingStep>
  public var dismissed: Bool

  public init(continued: Set<OnboardingStep> = [], dismissed: Bool = false) {
    self.continued = continued
    self.dismissed = dismissed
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

/// The setup flow: which step shows, Continue, Skip, Finish, Finish setup later.
@MainActor
@Observable
public final class OnboardingModel {
  public private(set) var step: OnboardingStep
  public private(set) var progress: OnboardingProgress
  /// Set when the owner leaves setup (Finish or later): the shell shows the tabs.
  public private(set) var isFinished = false

  private let preferences: Preferences
  private let userId: String

  public init(profile: ProfileView, preferences: Preferences) {
    self.preferences = preferences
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

  /// Marks this step done here and moves on; on the last step, Finish leaves setup.
  public func continueStep() {
    var local = progress.local
    local.continued.insert(step)
    if let next = step.next {
      save(local)
      step = next
    } else {
      // Finish: setup was seen to the end, so it does not come back on its own for skipped steps
      // (Settings offers it again while a step is left).
      local.dismissed = true
      save(local)
      isFinished = true
    }
  }

  /// Moves on without marking the step done.
  public func skipStep() {
    if let next = step.next { step = next }
  }

  /// "Finish setup later": leaves setup on this iPhone until Settings opens it again.
  public func finishLater() {
    var local = progress.local
    local.dismissed = true
    save(local)
    isFinished = true
  }

  /// The profile came back from the server (after a pull or a step that created something).
  public func update(server: OnboardingState) {
    progress = OnboardingProgress(server: server, local: progress.local)
  }

  private func save(_ local: OnboardingLocalState) {
    progress = OnboardingProgress(server: progress.server, local: local)
    preferences.set(local, for: PreferenceKeys.onboarding(userId: userId))
  }

  /// Settings → "Finish setting up nett": forget "later" so the shell shows setup again.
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
