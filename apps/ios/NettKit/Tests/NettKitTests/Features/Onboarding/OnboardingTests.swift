import Foundation
import Testing

@testable import NettKit

@Suite("Onboarding: steps and progress")
struct OnboardingProgressTests {
  func flags(done: Set<OnboardingStep> = [], continued: Set<OnboardingStep> = [], dismissed: Bool = false)
    -> OnboardingState
  {
    func steps(_ set: Set<OnboardingStep>) -> SetupSteps {
      SetupSteps(
        accountsDone: set.contains(.accounts), shortcutDone: set.contains(.textCapture),
        firstImportDone: set.contains(.importStatement), agentDone: set.contains(.agent))
    }
    let all = done.union(continued)
    let s = steps(all)
    return OnboardingState(
      accountsDone: s.accountsDone, shortcutDone: s.shortcutDone, firstImportDone: s.firstImportDone,
      agentDone: s.agentDone, dismissed: dismissed, continued: steps(continued))
  }

  @Test("the web's four steps, in order, with the phone's title for the iPhone step")
  func steps() {
    #expect(OnboardingStep.allCases.map(\.title) == [
      "Add your accounts", "Connect this iPhone", "Import a statement", "Connect your agent",
    ])
    #expect(OnboardingStep.allCases.map(\.short) == ["Accounts", "SMS", "Statement", "Agent"])
    #expect(OnboardingStep.accounts.next == .textCapture)
    #expect(OnboardingStep.agent.next == nil)
  }

  @Test("resumes at the first step not continued, on the server or here; not at the first thing that exists")
  func resume() {
    #expect(OnboardingProgress(server: flags(), local: .init()).currentStep == .accounts)
    #expect(OnboardingProgress(server: flags(done: [.accounts]), local: .init()).currentStep == .accounts)
    #expect(OnboardingProgress(server: flags(continued: [.accounts]), local: .init()).currentStep == .textCapture)
    #expect(
      OnboardingProgress(server: flags(continued: [.accounts]), local: .init(continued: [.textCapture])).currentStep
        == .importStatement)
    #expect(
      OnboardingProgress(server: flags(continued: Set(OnboardingStep.allCases)), local: .init()).currentStep
        == .accounts)
  }

  @Test("offered until every step is done, never in the demo, not once dismissed there or here")
  func offer() {
    #expect(OnboardingProgress(server: flags(), local: .init()).shouldOffer(isDemo: false))
    #expect(!OnboardingProgress(server: flags(), local: .init()).shouldOffer(isDemo: true))
    #expect(!OnboardingProgress(server: flags(dismissed: true), local: .init()).shouldOffer(isDemo: false))
    #expect(!OnboardingProgress(server: flags(), local: .init(dismissed: true)).shouldOffer(isDemo: false))
    #expect(!OnboardingProgress(server: flags(done: Set(OnboardingStep.allCases)), local: .init()).shouldOffer(isDemo: false))
    let mixed = OnboardingProgress(
      server: flags(done: [.accounts, .textCapture]), local: .init(continued: [.importStatement, .agent]))
    #expect(!mixed.shouldOffer(isDemo: false))
    #expect(mixed.doneCount == 4)
  }
}

@Suite("Onboarding: the flow")
@MainActor
struct OnboardingModelTests {
  func model(_ onboarding: OnboardingState = Shell.freshOnboarding) -> (OnboardingModel, Preferences) {
    let preferences = Preferences.inMemory()
    return (OnboardingModel(profile: Shell.profile(onboarding: onboarding), preferences: preferences), preferences)
  }

  @Test("Continue marks the step done here and moves on; the eyebrow counts")
  func continueStep() async {
    let (model, preferences) = model()
    #expect(model.eyebrow == "Set up Nett · Step 1 of 4")
    await model.continueStep()
    #expect(model.step == .textCapture)
    #expect(model.isDone(.accounts))
    #expect(preferences.value(PreferenceKeys.onboarding(userId: Shell.userId))?.continued == [.accounts])
    #expect(model.eyebrow == "Set up Nett · Step 2 of 4")
  }

  @Test("Skip moves on without marking anything")
  func skip() {
    let (model, preferences) = model()
    model.skipStep()
    #expect(model.step == .textCapture)
    #expect(!model.isDone(.accounts))
    #expect(preferences.value(PreferenceKeys.onboarding(userId: Shell.userId)) == nil)
  }

  @Test("Finish on the last step leaves setup for good, even with skipped steps")
  func finish() async {
    let (model, preferences) = model()
    model.select(.agent)
    #expect(model.isLastStep)
    await model.continueStep()
    #expect(model.isFinished)
    let local = preferences.value(PreferenceKeys.onboarding(userId: Shell.userId))
    #expect(local?.dismissed == true)
    #expect(local?.continued == [.agent])
  }

  @Test("Finish setup later is remembered for this account; Settings can reopen it")
  func later() async {
    let (model, preferences) = model()
    await model.finishLater()
    #expect(model.isFinished)
    let progress = OnboardingModel.progress(for: Shell.profile(), preferences: preferences)
    #expect(!progress.shouldOffer(isDemo: false))
    OnboardingModel.reopen(userId: Shell.userId, preferences: preferences)
    #expect(OnboardingModel.progress(for: Shell.profile(), preferences: preferences).shouldOffer(isDemo: false))
    #expect(!OnboardingModel.progress(for: Shell.profile(userId: Shell.otherUser), preferences: preferences).local.dismissed)
  }

  @Test("each choice is written to the server; once there it is no longer kept here")
  func writes() async throws {
    let source = ProfileSource(Shell.profile())
    let preferences = Preferences.inMemory()
    let model = OnboardingModel(profile: Shell.profile(), preferences: preferences) { patch in
      try source.update(patch)
    }
    await model.continueStep()
    #expect(source.patches == [OnboardingPatch(accountsDone: true)])
    #expect(preferences.value(PreferenceKeys.onboarding(userId: Shell.userId)) == OnboardingLocalState())
    #expect(model.isDone(.accounts) && model.step == .textCapture)
    await model.finishLater()
    #expect(source.patches.last == OnboardingPatch(dismissed: true))
    #expect(model.progress.server.dismissed)
  }

  @Test("a failed write keeps the choice here, as the patch to send later")
  func failedWrite() async {
    let preferences = Preferences.inMemory()
    let model = OnboardingModel(profile: Shell.profile(), preferences: preferences) { _ in throw APIError.offline }
    await model.continueStep()
    await model.continueStep()
    let local = preferences.value(PreferenceKeys.onboarding(userId: Shell.userId))
    #expect(local == OnboardingLocalState(continued: [.accounts, .textCapture]))
    #expect(local?.patch(against: Shell.freshOnboarding) == OnboardingPatch(accountsDone: true, shortcutDone: true))
    #expect(OnboardingLocalState().patch(against: Shell.freshOnboarding) == nil)
  }

  @Test("progress from the server (an account was added) shows as done without moving the step")
  func serverUpdate() {
    let (model, _) = model()
    var server = Shell.freshOnboarding
    server.accountsDone = true
    model.update(server: server)
    #expect(model.isDone(.accounts))
    #expect(model.step == .accounts)
  }

  // MARK: The first day Nett counts (the web's first step)

  /// A model on a profile with no first day yet, writing to `source` (today 3 Dec 2026 in Colombo).
  func unsetModel(_ source: ProfileSource, preferences: Preferences = .inMemory()) -> OnboardingModel {
    OnboardingModel(profile: Shell.profile(trackFrom: nil), preferences: preferences, now: SampleData.now) {
      try source.update($0)
    }
  }

  @Test("Continue on the first step saves the first of this month when no day is set, as the web")
  func continueSavesDefault() async {
    let source = ProfileSource(Shell.profile(trackFrom: nil))
    let preferences = Preferences.inMemory()
    let model = unsetModel(source, preferences: preferences)
    #expect(model.trackFromToSave == "2026-12-01")
    await model.continueStep()
    #expect(source.trackFroms == ["2026-12-01"])
    #expect(source.patches == [OnboardingPatch(accountsDone: true)])
    #expect(model.trackFrom == "2026-12-01" && model.trackFromToSave == nil)
    #expect(preferences.value(PreferenceKeys.onboarding(userId: Shell.userId)) == OnboardingLocalState())
  }

  @Test("Finish setup later on the first step saves the day too, as the web's footer")
  func laterSavesDefault() async {
    let source = ProfileSource(Shell.profile(trackFrom: nil))
    await unsetModel(source).finishLater()
    #expect(source.trackFroms == ["2026-12-01"])
    #expect(source.patches == [OnboardingPatch(dismissed: true)])
  }

  @Test("a day already set, or any other step, saves no day")
  func noDefault() async {
    let set = ProfileSource(Shell.profile())
    let model = OnboardingModel(profile: Shell.profile(), preferences: .inMemory(), now: SampleData.now) {
      try set.update($0)
    }
    #expect(model.trackFromToSave == nil)
    await model.continueStep()
    let unset = ProfileSource(Shell.profile(trackFrom: nil))
    let other = unsetModel(unset)
    other.select(.textCapture)
    #expect(other.trackFromToSave == nil)
    await other.continueStep()
    #expect(set.trackFroms.isEmpty && unset.trackFroms.isEmpty)
  }

  @Test("once the first step's picker saved a day, Continue saves none")
  func pickerFirst() async {
    let source = ProfileSource(Shell.profile(trackFrom: nil))
    let model = unsetModel(source)
    model.update(profile: Shell.profile(trackFrom: "2026-10-01"))
    #expect(model.trackFrom == "2026-10-01" && model.trackFromToSave == nil)
    await model.continueStep()
    #expect(source.trackFroms.isEmpty)
  }

  @Test("offline, the day is kept here with the step, and sent with it while the server has none")
  func offlineDay() throws {
    let preferences = Preferences.inMemory()
    let local = OnboardingLocalState(continued: [.accounts], trackFrom: "2026-12-01")
    preferences.set(local, for: PreferenceKeys.onboarding(userId: Shell.userId))
    #expect(
      local.profilePatch(against: Shell.profile(trackFrom: nil))
        == ProfilePatch(trackFrom: "2026-12-01", onboarding: OnboardingPatch(accountsDone: true)))
    // A day set elsewhere meanwhile wins: only the flag goes.
    #expect(
      local.profilePatch(against: Shell.profile(trackFrom: "2026-11-01"))
        == ProfilePatch(onboarding: OnboardingPatch(accountsDone: true)))
    var continued = Shell.freshOnboarding
    continued.accountsDone = true
    continued.continued.accountsDone = true
    #expect(local.remaining(after: Shell.profile(onboarding: continued, trackFrom: "2026-12-01")) == OnboardingLocalState())
    #expect(OnboardingLocalState().profilePatch(against: Shell.profile(trackFrom: nil)) == nil)
  }

  @Test("a failed Continue keeps the day it would have saved")
  func failedDay() async {
    let preferences = Preferences.inMemory()
    let model = OnboardingModel(profile: Shell.profile(trackFrom: nil), preferences: preferences, now: SampleData.now) {
      _ in throw APIError.offline
    }
    await model.continueStep()
    #expect(
      preferences.value(PreferenceKeys.onboarding(userId: Shell.userId))
        == OnboardingLocalState(continued: [.accounts], trackFrom: "2026-12-01"))
  }

  @Test("what older builds stored still reads, with no day")
  func olderStored() throws {
    let json = #"{"continued":["accounts"],"dismissed":false}"#
    let local = try JSONDecoder().decode(OnboardingLocalState.self, from: Data(json.utf8))
    #expect(local == OnboardingLocalState(continued: [.accounts]))
  }
}
