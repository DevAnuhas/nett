import NettKit
import SwiftUI

/// Setup after the first sign-in (D14 a, proposed): the web's four steps and rules, natively.
/// Accounts and the statement open the real sheets; "Connect this iPhone" is text capture; the
/// agent step is Settings → Agents. Continue marks a step done on this iPhone (the API cannot
/// write the web's flags yet); "Finish setup later" leaves until Settings offers it again.
struct OnboardingScreen: View {
  let model: OnboardingModel
  @Environment(ShellContext.self) private var shell
  @State private var path: [AppRoute] = []
  /// The first step's accounts; a failed read says so with Try again (UX audit, 9 Dec 2026).
  @State private var accounts: SetupAccountsModel?
  /// The first step's first day Nett counts (the web's onboarding shows its TrackFromForm there).
  @State private var trackFrom: TrackFromModel?

  var body: some View {
    NavigationStack(path: $path) {
      ScrollView {
        VStack(alignment: .leading, spacing: 24) {
          OnboardingStepper(model: model)
          header
          stepBody
        }
        .padding(20)
        .frame(maxWidth: 560, alignment: .leading)
        .frame(maxWidth: .infinity)
      }
      .background(Color.palette.page)
      .safeAreaInset(edge: .bottom) { footer }
      .toolbar {
        ToolbarItem(placement: .topBarTrailing) {
          Button("Finish setup later") { Task { await model.finishLater() } }
        }
      }
      .navigationDestination(for: AppRoute.self) { RouteDestination(route: $0) }
    }
    .routerSheets(shell.router)
    .task(id: model.step) { await loadStep() }
    .task { makeTrackFrom() }
    .onChange(of: shell.gate.profile) { _, fresh in
      if let fresh { trackFrom?.replace(with: fresh) }
    }
    .onChange(of: shell.router.sheet) { _, sheet in
      // An account was added or a statement imported: the server's flags may have moved.
      if sheet == nil { Task { await refresh() } }
    }
    .onChange(of: model.isFinished) { _, finished in
      if finished { shell.gate.leaveOnboarding() }
    }
    .sensoryFeedback(.selection, trigger: model.step)
  }

  // MARK: Parts

  private var header: some View {
    VStack(alignment: .leading, spacing: 8) {
      Text(model.eyebrow).font(.subheadline.weight(.medium)).foregroundStyle(Color.palette.textMuted)
      Text(model.step.title).font(.largeTitle.weight(.bold)).foregroundStyle(Color.palette.textPrimary)
        .accessibilityAddTraits(.isHeader)
      Text(model.step.intro).foregroundStyle(Color.palette.textMuted)
    }
  }

  @ViewBuilder private var stepBody: some View {
    switch model.step {
    case .accounts:
      VStack(alignment: .leading, spacing: 12) {
        if let trackFrom {
          TrackFromCard(model: trackFrom) { saved in shell.gate.update(profile: saved) }
        }
        if let accounts {
          SetupAccountsList(model: accounts)
        }
        stepButton("Add an account", systemImage: "plus") { shell.router.open(.addAccount) }
      }
    case .textCapture:
      stepLink("Set up text capture", systemImage: "message.badge.filled.fill", route: .textCapture)
    case .importStatement:
      VStack(alignment: .leading, spacing: 12) {
        stepButton("Import a statement", systemImage: "square.and.arrow.down") { shell.router.open(.importFile) }
        Text("No statement to hand? Skip this step: SMS estimates work on their own until the first one arrives.")
          .font(.footnote)
          .foregroundStyle(Color.palette.textMuted)
      }
    case .agent:
      stepLink("Create an agent token", systemImage: "cpu", route: .agents)
    }
  }

  private func stepButton(_ title: String, systemImage: String, action: @escaping () -> Void) -> some View {
    Button(action: action) {
      Label(title, systemImage: systemImage).frame(maxWidth: .infinity)
    }
    .buttonStyle(.nettSecondary)
    .controlSize(.large)
  }

  private func stepLink(_ title: String, systemImage: String, route: AppRoute) -> some View {
    NavigationLink(value: route) {
      HStack {
        Label(title, systemImage: systemImage)
        Spacer()
        RowChevron()
      }
      .frame(maxWidth: .infinity)
    }
    .buttonStyle(.nettSecondary)
    .controlSize(.large)
  }

  /// Continue (or Finish on the last step) is the one way forward; Skip moves on quietly.
  private var footer: some View {
    VStack(spacing: 8) {
      PrimaryButton(model.isLastStep ? "Finish" : "Continue") {
        Task { await model.continueStep() }
      }
      .controlSize(.large)
      if !model.isLastStep {
        // A 44 pt tall target across the bar, not just the words (UX audit, 9 Dec 2026).
        Button {
          model.skipStep()
        } label: {
          Text("Skip this step")
            .frame(maxWidth: .infinity, minHeight: ControlSpacing.minimumTarget)
            .contentShape(.rect)
        }
        .buttonStyle(.borderless)
      }
    }
    .padding(.horizontal, 20)
    .padding(.vertical, 12)
    .background(.bar)
  }

  // MARK: Data

  private func makeTrackFrom() {
    guard trackFrom == nil, let profile = shell.gate.profile else { return }
    let api = shell.services.api
    trackFrom = TrackFromModel(profile: profile, now: .now, countsSuggestedWhenUnset: true) { try await api.updateMe($0) }
  }

  private func loadStep() async {
    guard model.step == .accounts else { return }
    if accounts == nil { accounts = SetupAccountsModel(api: shell.services.api) }
    if accounts?.accounts == nil { await accounts?.load() }
  }

  private func refresh() async {
    await shell.gate.reloadProfile()
    if model.step == .accounts { await accounts?.load() }
  }
}

/// The accounts already added, ticked. While the first read runs, a spinner that says so; when it
/// fails, the reason and Try again (never an endless spinner, UX audit, 9 Dec 2026). A later failure keeps
/// the list and says it under it.
private struct SetupAccountsList: View {
  let model: SetupAccountsModel

  var body: some View {
    if let accounts = model.accounts {
      ForEach(accounts) { account in
        Label(account.name, systemImage: "checkmark.circle.fill")
          .foregroundStyle(Color.palette.textPrimary)
      }
      if let error = model.loadError {
        Text(error).font(.footnote).foregroundStyle(Color.palette.textMuted)
      }
    } else if let error = model.loadError {
      VStack(alignment: .leading, spacing: 8) {
        Label(SetupAccountsModel.loadFailed, systemImage: "exclamationmark.triangle")
          .font(.headline)
          .foregroundStyle(Color.palette.textPrimary)
        Text(error).foregroundStyle(Color.palette.textMuted)
        RetryButton { await model.load() }
      }
      .accessibilityElement(children: .contain)
    } else {
      ProgressView("Loading your accounts")
    }
  }
}

/// The four steps as tappable segments: any step can be opened; finished ones are ticked. Each
/// step's name is shown whole on one line in an equal share of the row, or, when any name would
/// not fit (large text, a narrow phone), the bars alone: the header just below already says "Step
/// 2 of 4" and the step's name (UX audit, 9 Dec 2026: names were cut and shrunk, "Statem…").
private struct OnboardingStepper: View {
  let model: OnboardingModel

  static let spacing: CGFloat = 6

  var body: some View {
    ViewThatFits(in: .horizontal) {
      EqualWidthHStack(spacing: Self.spacing) { segments(named: true) }
      EqualWidthHStack(spacing: Self.spacing) { segments(named: false) }
    }
  }

  private func segments(named: Bool) -> some View {
    ForEach(OnboardingStep.allCases) { step in
      segment(step, named: named)
    }
  }

  private func segment(_ step: OnboardingStep, named: Bool) -> some View {
    let current = step == model.step
    let done = model.isDone(step)
    return Button {
      model.select(step)
    } label: {
      VStack(alignment: .leading, spacing: 6) {
        Capsule()
          .fill(current ? Color.palette.accent : done ? Color.palette.accent.opacity(0.5) : Color.palette.border)
          .frame(height: 4)
        if named {
          HStack(spacing: 3) {
            if done { Image(systemName: "checkmark").font(.caption2.weight(.bold)) }
            Text(step.short).lineLimit(1)
          }
          .font(.caption.weight(current ? .semibold : .regular))
          .foregroundStyle(current ? Color.palette.textPrimary : Color.palette.textMuted)
        }
      }
      .frame(maxWidth: .infinity, minHeight: 44, alignment: .topLeading)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityLabel("Step \(OnboardingStep.allCases.firstIndex(of: step).map { $0 + 1 } ?? 1): \(step.title)")
    .accessibilityValue(done ? "Done" : "")
    .accessibilityAddTraits(current ? .isSelected : [])
  }
}

#Preview("Setup") {
  let shell = ShellContext.preview()
  OnboardingScreen(model: OnboardingModel(profile: SampleData.onboardingPreviewProfile, preferences: .inMemory()))
    .shellEnvironment(shell)
}
#Preview("Setup, dark") {
  let shell = ShellContext.preview()
  OnboardingScreen(model: OnboardingModel(profile: SampleData.onboardingPreviewProfile, preferences: .inMemory()))
    .shellEnvironment(shell).preferredColorScheme(.dark)
}
#Preview("Setup, large text") {
  let shell = ShellContext.preview()
  OnboardingScreen(model: OnboardingModel(profile: SampleData.onboardingPreviewProfile, preferences: .inMemory()))
    .shellEnvironment(shell).dynamicTypeSize(.accessibility3)
}

extension SampleData {
  /// The sample owner with setup not started (previews of the setup flow).
  static var onboardingPreviewProfile: ProfileView {
    var profile = SampleData.profile
    profile.onboarding = OnboardingState(
      accountsDone: true, shortcutDone: false, firstImportDone: false, agentDone: false, dismissed: false,
      continued: SetupSteps(accountsDone: false, shortcutDone: false, firstImportDone: false, agentDone: false))
    return profile
  }
}
