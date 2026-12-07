import Foundation
import Synchronization
import Testing

@testable import NettKit

/// Serves one profile (or an error), counts the asks, and takes onboarding and first-day patches as
/// the server does (merged in; `failWrites` makes them fail as offline).
final class ProfileSource: Sendable {
  private struct State {
    var profile: ProfileView?
    var error: APIError?
    var calls = 0
    var patches: [OnboardingPatch] = []
    var trackFroms: [String] = []
    var failWrites = false
  }

  private let state: Mutex<State>
  /// A held read: taken as the profile was when it started, answered on `releaseRead()`.
  private struct Hold {
    var armed = false
    var waiting: CheckedContinuation<Void, Never>?
  }
  private let hold = Mutex(Hold())

  init(_ profile: ProfileView?, error: APIError? = nil) {
    state = Mutex(State(profile: profile, error: error))
  }

  /// The next read takes the profile (or the failure) as it is now, then waits for `releaseRead()`.
  func holdNextRead() { hold.withLock { $0.armed = true } }
  /// Returns once the held read is waiting.
  func readArrived() async {
    while hold.withLock({ $0.waiting == nil }) { await Task.yield() }
  }
  func releaseRead() {
    hold.withLock {
      $0.waiting?.resume()
      $0.waiting = nil
    }
  }

  func set(_ profile: ProfileView) { state.withLock { $0.profile = profile; $0.error = nil } }
  /// The next profile reads fail with `error` (nil: they succeed again).
  func failReads(with error: APIError?) { state.withLock { $0.error = error } }
  var calls: Int { state.withLock { $0.calls } }
  var patches: [OnboardingPatch] { state.withLock { $0.patches } }
  /// Every `trackFrom` written, in order.
  var trackFroms: [String] { state.withLock { $0.trackFroms } }
  var profile: ProfileView? { state.withLock { $0.profile } }
  func failWrites(_ fail: Bool) { state.withLock { $0.failWrites = fail } }

  func update(_ patch: ProfilePatch) throws -> ProfileView {
    try state.withLock { state in
      if state.failWrites { throw APIError.offline }
      guard var profile = state.profile, patch.onboarding != nil || patch.trackFrom != nil else {
        throw APIError.invalidInput("x")
      }
      if let day = patch.trackFrom {
        state.trackFroms.append(day)
        profile.trackFrom = day
      }
      guard let onboarding = patch.onboarding else {
        state.profile = profile
        return profile
      }
      state.patches.append(onboarding)
      func merge(_ value: Bool?, _ done: inout Bool, _ continued: inout Bool) {
        guard let value else { return }
        continued = value
        done = value
      }
      merge(onboarding.accountsDone, &profile.onboarding.accountsDone, &profile.onboarding.continued.accountsDone)
      merge(onboarding.shortcutDone, &profile.onboarding.shortcutDone, &profile.onboarding.continued.shortcutDone)
      merge(
        onboarding.firstImportDone, &profile.onboarding.firstImportDone, &profile.onboarding.continued.firstImportDone)
      merge(onboarding.agentDone, &profile.onboarding.agentDone, &profile.onboarding.continued.agentDone)
      if let dismissed = onboarding.dismissed { profile.onboarding.dismissed = dismissed }
      state.profile = profile
      return profile
    }
  }

  func fetch() async throws -> ProfileView {
    let (profile, error) = state.withLock { state in
      state.calls += 1
      return (state.profile, state.error)
    }
    let held = hold.withLock { hold in
      defer { hold.armed = false }
      return hold.armed
    }
    if held {
      await withCheckedContinuation { continuation in hold.withLock { $0.waiting = continuation } }
    }
    if let error { throw error }
    guard let profile else { throw APIError.offline }
    return profile
  }
}

@Suite("Shell: the gate between sign-in, setup and the tabs")
@MainActor
struct AppGateTests {
  let clock = TestClock()

  /// The app lock as the gate sees it; a test lifts it.
  @MainActor final class Lock {
    var isLocked: Bool
    init(_ isLocked: Bool) { self.isLocked = isLocked }
  }

  struct Harness {
    let gate: AppGateModel
    let api: MockNettAPI
    let sessions: SessionManager
    let deviceStore: DeviceTokenStore
    let preferences: Preferences
    let source: ProfileSource
    let widgetReloads: Counter
    let transport: RecordingTransport
    let lock: Lock
    let pending: PendingPKCEStore
    let appLock: AppLockModel
    let authenticator: FakeAuthenticator
    let capture: TextCaptureSetup
  }

  func harness(
    profile: ProfileView? = Shell.profile(), error: APIError? = nil, signedIn: Bool = true,
    replies: [RecordingTransport.Reply] = [], canMakePasskeys: Bool = true, authTransport: RecordingTransport? = nil,
    signOutTransport: RecordingTransport? = nil, afterProfileWrite: (@Sendable () async -> Void)? = nil,
    beforeDeviceList: (@Sendable () async -> Void)? = nil,
    makeRegistrar: ((MockNettAPI, DeviceTokenStore, SessionManager) -> DeviceRegistrar)? = nil,
    locked: Bool = false, lockMethod: DeviceOwnerMethod = .faceID, lockOutcomes: [DeviceOwnerOutcome] = [],
    upgraded: Bool = false,
    appGroupURL: URL? = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
  ) -> Harness {
    let (client, sessions, transport, _) = Shell.auth(replies, signedIn: signedIn, clock: clock, authTransport: authTransport)
    let lock = Lock(locked)
    let api = MockNettAPI(now: clock.date)
    let signOutAPI: any NettAPI = if let signOutTransport { APITest.api(signOutTransport, tokens: sessions) } else { api }
    let preferences = Preferences.inMemory()
    // `upgraded`: this build has run on this iPhone before, so whoever Nett opens with is not the
    // earlier build's owner (they are new to the lock unless they stored a choice).
    if upgraded { preferences.set(AppLockMigration(unclaimed: nil), for: PreferenceKeys.appLockMigration) }
    let authenticator = FakeAuthenticator(lockOutcomes, method: lockMethod)
    let appLock = AppLockModel(preferences: preferences, authenticator: authenticator, now: clock.now)
    let deviceStore = Shell.deviceStore()
    let registrar = makeRegistrar?(api, deviceStore, sessions)
      ?? Shell.registrar(api: api, store: deviceStore, beforeList: beforeDeviceList)
    let capture = TextCaptureSetup(registrar: registrar, preferences: preferences, deviceName: "iPhone 14 Pro")
    let source = ProfileSource(profile, error: error)
    let reloads = Counter()
    let pending = PendingPKCEStore(keychain: InMemoryKeychain(), now: clock.now)
    let signIn = SignInModel(service: SignInService(client: client, sessions: sessions, pending: pending), now: clock.now)
    let gate = AppGateModel(
      sessions: sessions, fetchProfile: { try await source.fetch() },
      updateProfile: {
        let fresh = try source.update($0)
        await afterProfileWrite?()
        return fresh
      },
      signIn: signIn,
      passkeyOffer: PasskeyOfferModel(
        account: PasskeyAccount(client: client, sessions: sessions), preferences: preferences, now: clock.now),
      capture: capture,
      preferences: preferences,
      signOut: SignOutSequence(
        api: signOutAPI,
        sessions: sessions, deviceStore: deviceStore, pendingSignIn: pending, preferences: preferences,
        snapshots: WidgetSnapshotWriter(directory: appGroupURL, reload: { _ = reloads.next() })),
      canMakePasskeys: { canMakePasskeys }, isLocked: { lock.isLocked }, lock: appLock)
    return Harness(
      gate: gate, api: api, sessions: sessions, deviceStore: deviceStore, preferences: preferences, source: source,
      widgetReloads: reloads, transport: transport, lock: lock, pending: pending, appLock: appLock,
      authenticator: authenticator, capture: capture)
  }

  // MARK: The lock (owner, 4 Dec 2026: off for someone new, offered in setup)

  @Test("someone new: setup opens on the lock question, asking nothing; Enable turns it on, then the steps")
  func lockOfferThenSetup() async {
    let h = harness(lockOutcomes: [.success], upgraded: true)
    await h.gate.apply(await h.sessions.state)
    #expect(h.gate.phase == .onboarding)
    #expect(h.gate.isOfferingLock)
    #expect(h.gate.onboarding?.step == .accounts, "the steps wait behind the question")
    #expect(h.authenticator.reasons.isEmpty, "no Face ID just for reaching it")
    #expect(!h.appLock.isEnabled, "off until they choose")

    #expect(await h.gate.answerLockOffer(enable: true) == .success)
    #expect(h.appLock.isEnabled)
    #expect(!h.gate.isOfferingLock)
    #expect(h.gate.phase == .onboarding, "setup's steps follow")
  }

  @Test(
    "Enable that is cancelled, fails or finds nothing: off, and setup carries on",
    arguments: [DeviceOwnerOutcome.cancelled, .failed, .unavailable])
  func lockOfferFails(_ outcome: DeviceOwnerOutcome) async {
    let h = harness(lockOutcomes: [outcome], upgraded: true)
    await h.gate.apply(await h.sessions.state)
    #expect(await h.gate.answerLockOffer(enable: true) == outcome)
    #expect(!h.appLock.isEnabled)
    #expect(!h.gate.isOfferingLock)
    #expect(h.gate.phase == .onboarding)
    #expect(h.gate.onboarding != nil)
  }

  @Test("setup already done: the question alone, then the tabs; Not now asks nothing")
  func lockOfferAlone() async {
    let h = harness(profile: SampleData.startingProfile, upgraded: true)
    await h.gate.apply(await h.sessions.state)
    #expect(h.gate.phase == .onboarding)
    #expect(h.gate.isOfferingLock)
    #expect(h.gate.onboarding == nil)
    #expect(await h.gate.answerLockOffer(enable: false) == nil)
    #expect(h.gate.phase == .ready)
    #expect(!h.appLock.isEnabled)
    #expect(h.authenticator.reasons.isEmpty)
  }

  @Test("asked once: signing out and in again, or opening again, never brings the question back")
  func lockOfferOnce() async {
    let h = harness(profile: SampleData.startingProfile, upgraded: true)
    await h.gate.apply(await h.sessions.state)
    await h.gate.answerLockOffer(enable: false)
    await h.gate.apply(.signedOut)
    await h.gate.apply(.signedIn(userId: Shell.userId, email: nil))
    #expect(!h.gate.isOfferingLock)
    #expect(h.gate.phase == .ready)
  }

  @Test("the person signed in when the update arrives keeps the lock on, is covered at once, and is not asked")
  func existingPersonKeepsLock() async {
    let h = harness(profile: SampleData.startingProfile)
    #expect(h.appLock.isLocked, "covered from the first frame")
    await h.gate.apply(await h.sessions.state)
    #expect(h.appLock.isEnabled)
    #expect(h.appLock.isLocked)
    #expect(!h.gate.isOfferingLock)
    #expect(h.gate.phase == .ready)
    #expect(h.preferences.value(PreferenceKeys.appLock(userId: Shell.userId)) == .earlierDefault)
  }

  @Test("no Face ID set up, or the demo: no question; setup and the tabs as before")
  func noLockOffer() async {
    for (profile, method) in [(Shell.profile(), DeviceOwnerMethod.passcode), (Shell.profile(isDemo: true), .faceID)] {
      let h = harness(profile: profile, lockMethod: method, upgraded: true)
      await h.gate.apply(await h.sessions.state)
      #expect(!h.gate.isOfferingLock)
      #expect(h.gate.phase == (profile.isDemo ? .ready : .onboarding))
      #expect(!h.appLock.isEnabled)
    }
  }

  @Test("signed out shows sign-in")
  func signedOut() async {
    let h = harness(signedIn: false)
    #expect(h.gate.phase == .starting)
    await h.gate.apply(await h.sessions.state)
    #expect(h.gate.phase == .signedOut)
  }

  @Test("signed in with setup still to do: onboarding, at the first step not continued")
  func onboarding() async {
    let h = harness()
    await h.gate.apply(await h.sessions.state)
    #expect(h.gate.phase == .onboarding)
    #expect(h.gate.onboarding?.step == .accounts)
    #expect(h.gate.profile?.userId == Shell.userId)
  }

  @Test("signed in with setup dismissed, done, or in the demo: the tabs")
  func ready() async {
    var dismissed = Shell.freshOnboarding
    dismissed.dismissed = true
    for profile in [Shell.profile(onboarding: dismissed), SampleData.startingProfile, Shell.profile(isDemo: true)] {
      let h = harness(profile: profile)
      await h.gate.apply(await h.sessions.state)
      #expect(h.gate.phase == .ready)
      #expect(h.gate.onboarding == nil)
    }
  }

  @Test("setup left for later is written to the server, so the web stops offering it too")
  func laterIsWritten() async {
    let h = harness()
    await h.gate.apply(await h.sessions.state)
    await h.gate.onboarding?.finishLater()
    h.gate.leaveOnboarding()
    #expect(h.gate.phase == .ready)
    #expect(h.source.patches == [OnboardingPatch(dismissed: true)])
    #expect(h.source.profile?.onboarding.dismissed == true)
    #expect(h.preferences.value(PreferenceKeys.onboarding(userId: Shell.userId)) == OnboardingLocalState(), "nothing left only here")
    #expect(h.gate.canReopenOnboarding)

    await h.gate.reopenOnboarding()
    #expect(h.gate.phase == .onboarding)
    #expect(h.source.patches.last == OnboardingPatch(dismissed: false))
    #expect(h.source.profile?.onboarding.dismissed == false)
  }

  @Test("offline, setup progress stays on this iPhone and goes to the server with the next profile read")
  func offlineProgressSentLater() async {
    let h = harness()
    h.source.failWrites(true)
    await h.gate.apply(await h.sessions.state)
    await h.gate.onboarding?.continueStep()
    await h.gate.onboarding?.finishLater()
    h.gate.leaveOnboarding()
    let kept = h.preferences.value(PreferenceKeys.onboarding(userId: Shell.userId))
    #expect(kept == OnboardingLocalState(continued: [.accounts], dismissed: true))

    let again = harness()
    again.preferences.set(kept ?? OnboardingLocalState(), for: PreferenceKeys.onboarding(userId: Shell.userId))
    await again.gate.apply(await again.sessions.state)
    #expect(again.gate.phase == .ready, "left for later here")
    #expect(again.source.patches == [OnboardingPatch(accountsDone: true, dismissed: true)])
    #expect(again.preferences.value(PreferenceKeys.onboarding(userId: Shell.userId)) == OnboardingLocalState())
  }

  @Test("offline on the first step with no day yet: the day goes with the next profile read too")
  func offlineDaySentLater() async {
    let h = harness(profile: Shell.profile(trackFrom: nil))
    h.source.failWrites(true)
    await h.gate.apply(await h.sessions.state)
    await h.gate.onboarding?.continueStep()
    let kept = h.preferences.value(PreferenceKeys.onboarding(userId: Shell.userId))
    let day = kept?.trackFrom
    #expect(day?.hasSuffix("-01") == true, "the first of this month")

    let again = harness(profile: Shell.profile(trackFrom: nil))
    again.preferences.set(kept ?? OnboardingLocalState(), for: PreferenceKeys.onboarding(userId: Shell.userId))
    await again.gate.apply(await again.sessions.state)
    #expect(again.source.trackFroms == [day].compactMap { $0 })
    #expect(again.source.patches == [OnboardingPatch(accountsDone: true)])
    #expect(again.preferences.value(PreferenceKeys.onboarding(userId: Shell.userId)) == OnboardingLocalState())
    #expect(again.gate.profile?.trackFrom == day)
  }

  // MARK: Start over

  /// Setup finished and left, on the server and on this iPhone.
  static var finishedSetup: OnboardingState {
    let all = SetupSteps(accountsDone: true, shortcutDone: true, firstImportDone: true, agentDone: true)
    return OnboardingState(
      accountsDone: true, shortcutDone: true, firstImportDone: true, agentDone: true, dismissed: true, continued: all)
  }

  @Test("after Start over setup starts again at its first step; this iPhone forgets the old setup")
  func startedOver() async throws {
    let key = PreferenceKeys.onboarding(userId: Shell.userId)
    let h = harness(profile: Shell.profile(onboarding: Self.finishedSetup))
    await h.gate.apply(await h.sessions.state)
    #expect(h.gate.phase == .ready)
    h.preferences.set(OnboardingLocalState(continued: [.agent], dismissed: true), for: key)
    // The server reset the workspace: setup flags gone, the first day set.
    h.source.set(Shell.profile(trackFrom: "2026-12-01"))
    await h.gate.workspaceWasReset()
    #expect(h.gate.phase == .onboarding)
    #expect(h.gate.onboarding?.step == .accounts)
    #expect(h.gate.profile?.trackFrom == "2026-12-01")
    #expect(h.preferences.value(key) == nil)
    #expect(h.source.patches.isEmpty, "nothing of the old setup is sent back")
  }

  @Test("after Start over this iPhone keeps its device and its token: texts keep flowing")
  func startedOverKeepsDevice() async throws {
    let h = harness(profile: Shell.profile(onboarding: Self.finishedSetup))
    await h.gate.apply(await h.sessions.state)
    await h.gate.waitForDeviceSetup()
    let device = try #require(try h.deviceStore.load())
    h.source.set(Shell.profile(trackFrom: "2026-12-01"))
    await h.gate.workspaceWasReset()
    await h.gate.waitForDeviceSetup()
    #expect(try h.deviceStore.load() == device)
    let calls = await h.api.calls
    #expect(calls.filter { $0 == "createDevice" }.count == 1 && !calls.contains("revokeDevice"))
  }

  @Test("after Start over offline the tabs show; setup waits for the profile")
  func startedOverOffline() async {
    let h = harness(profile: Shell.profile(onboarding: Self.finishedSetup))
    await h.gate.apply(await h.sessions.state)
    h.source.failReads(with: .offline)
    await h.gate.workspaceWasReset()
    #expect(h.gate.phase == .ready && h.gate.onboarding == nil)
    #expect(h.gate.profileError == APIError.offline.userMessage)
  }

  @Test("Start over's aftermath does nothing while signed out")
  func startedOverSignedOut() async {
    let h = harness(signedIn: false)
    await h.gate.apply(await h.sessions.state)
    let key = PreferenceKeys.onboarding(userId: Shell.userId)
    h.preferences.set(OnboardingLocalState(dismissed: true), for: key)
    await h.gate.workspaceWasReset()
    #expect(h.gate.phase == .signedOut)
    #expect(h.preferences.value(key) == OnboardingLocalState(dismissed: true))
  }

  @Test("offline profile: the tabs open anyway and say why later; no device is made")
  func offlineProfile() async throws {
    let h = harness(profile: nil, error: .offline)
    await h.gate.apply(await h.sessions.state)
    #expect(h.gate.phase == .ready)
    #expect(h.gate.profile == nil)
    #expect(h.gate.profileError == APIError.offline.userMessage)
    await h.gate.waitForDeviceSetup()
    #expect(try h.deviceStore.load() == nil)
    #expect(!(await h.api.calls.contains("createDevice")))
  }

  @Test("a profile read overtaken by a save never puts the older profile back")
  func staleReadDropped() async throws {
    let h = harness()
    await h.gate.apply(await h.sessions.state)
    var saved = try #require(h.gate.profile)
    saved.aiEnabled = false
    saved.digestHour = 6
    h.source.holdNextRead()
    let reading = Task { await h.gate.reloadProfile() }
    await h.source.readArrived()
    h.gate.update(profile: saved)
    h.source.releaseRead()
    await reading.value
    #expect(h.gate.profile == saved, "the save landed after the read started: it stays")
  }

  @Test("a failed read overtaken by a save keeps the saved profile, with no error")
  func staleFailureDropped() async throws {
    let h = harness()
    await h.gate.apply(await h.sessions.state)
    var saved = try #require(h.gate.profile)
    saved.digestHour = 6
    h.source.failReads(with: .offline)
    h.source.holdNextRead()
    let reading = Task { await h.gate.reloadProfile() }
    await h.source.readArrived()
    h.gate.update(profile: saved)
    h.source.releaseRead()
    await reading.value
    #expect(h.gate.profile == saved && h.gate.profileError == nil)
  }

  @Test("a later profile read wins when the first response comes back last")
  func overlappingReads() async throws {
    let h = harness()
    await h.gate.apply(await h.sessions.state)
    var newer = try #require(h.gate.profile)
    newer.digestHour = 6
    h.source.holdNextRead()
    let reading = Task { await h.gate.reloadProfile() }
    await h.source.readArrived()
    h.source.set(newer)
    await h.gate.reloadProfile()
    h.source.releaseRead()
    await reading.value
    #expect(h.gate.profile == newer)
  }

  @Test("a save clears an earlier read's error")
  func saveClearsError() async throws {
    let h = harness()
    await h.gate.apply(await h.sessions.state)
    let saved = try #require(h.gate.profile)
    h.source.failReads(with: .offline)
    await h.gate.reloadProfile()
    #expect(h.gate.profileError != nil)
    h.gate.update(profile: saved)
    #expect(h.gate.profile == saved && h.gate.profileError == nil)
  }

  @Test("a profile read still on its way at sign-out never brings the profile back")
  func readAfterSignOutDropped() async throws {
    let h = harness()
    await h.gate.apply(await h.sessions.state)
    h.source.holdNextRead()
    let reading = Task { await h.gate.reloadProfile() }
    await h.source.readArrived()
    await h.gate.apply(.signedOut)
    h.source.releaseRead()
    await reading.value
    #expect(h.gate.profile == nil && h.gate.phase == .signedOut)
  }

  @Test("a read with no save meanwhile lands as before")
  func readLands() async throws {
    let h = harness()
    await h.gate.apply(await h.sessions.state)
    var newer = try #require(h.gate.profile)
    newer.digestHour = 9
    h.source.set(newer)
    h.source.holdNextRead()
    let reading = Task { await h.gate.reloadProfile() }
    await h.source.readArrived()
    h.source.releaseRead()
    await reading.value
    #expect(h.gate.profile == newer)
  }

  @Test("after sign-in this iPhone gets its device, once, named by its model")
  func deviceSetup() async throws {
    let h = harness()
    await h.gate.apply(await h.sessions.state)
    await h.gate.waitForDeviceSetup()
    let stored = try #require(try h.deviceStore.load())
    #expect(stored.userId == Shell.userId)
    #expect(stored.name == "iPhone 14 Pro")
    await h.gate.reloadProfile()
    await h.gate.waitForDeviceSetup()
    #expect(await h.api.calls.filter { $0 == "createDevice" }.count == 1)
  }

  @Test("no device in the demo, or once text capture was stopped here")
  func noDevice() async throws {
    let demo = harness(profile: Shell.profile(isDemo: true))
    await demo.gate.apply(await demo.sessions.state)
    await demo.gate.waitForDeviceSetup()
    #expect(try demo.deviceStore.load() == nil)

    let stopped = harness()
    stopped.preferences.set(true, for: PreferenceKeys.captureStopped(userId: Shell.userId))
    await stopped.gate.apply(await stopped.sessions.state)
    await stopped.gate.waitForDeviceSetup()
    #expect(try stopped.deviceStore.load() == nil)
  }

  @Test("a token refresh for the same person changes nothing")
  func sameUser() async {
    let h = harness()
    await h.gate.apply(await h.sessions.state)
    await h.gate.apply(.signedIn(userId: Shell.userId, email: "new@example.invalid"))
    #expect(h.source.calls == 1)
    #expect(h.gate.email == "new@example.invalid")
  }

  @Test("an email sign-in offers a passkey once the profile is known; not in the demo")
  func passkeyOffer() async {
    let options = [RecordingTransport.Reply.json(200), .json(200, GoTrueSamples.session())]
    let h = harness(profile: Shell.profile(userId: GoTrueSamples.userId), signedIn: false, replies: options)
    await h.gate.apply(await h.sessions.state)
    h.gate.signIn.email = "person@example.com"
    await h.gate.signIn.sendEmail()
    #expect(await h.gate.handle(url: URL(string: "nett://auth/callback?code=abc-123")!))
    #expect(h.gate.passkeyOffer.phase == .hidden, "not before the profile is known")
    await h.gate.apply(await h.sessions.state)
    #expect(h.gate.passkeyOffer.phase == .offer)

    let demo = harness(
      profile: Shell.profile(userId: GoTrueSamples.userId, isDemo: true), signedIn: false, replies: options)
    await demo.gate.apply(await demo.sessions.state)
    demo.gate.signIn.email = "person@example.com"
    await demo.gate.signIn.sendEmail()
    _ = await demo.gate.handle(url: URL(string: "nett://auth/callback?code=abc-123")!)
    await demo.gate.apply(await demo.sessions.state)
    #expect(demo.gate.passkeyOffer.phase == .hidden)
  }

  // MARK: Sign-in links (any app can open one)

  static let codeLink = URL(string: "nett://auth/callback?code=abc-123")!
  static let hashLink = URL(string: "https://nettledger.com/auth/confirm?token_hash=h1&type=email&via=app")!

  @Test("signed in, a sign-in link of either shape is dropped: no request, the session unchanged")
  func linkWhileSignedIn() async {
    let h = harness(replies: [.json(200, GoTrueSamples.session(email: "attacker@example.com"))])
    await h.gate.apply(await h.sessions.state)
    let before = await h.sessions.currentSession
    #expect(await h.gate.handle(url: Self.hashLink), "a sign-in link is never routed as a deep link")
    #expect(await h.gate.handle(url: Self.codeLink))
    #expect(h.transport.requests.isEmpty)
    #expect(await h.sessions.currentSession == before)
    #expect(h.gate.signIn.linkError == nil)
  }

  @Test("while the app lock is up a link never completes; once unlocked it does, signed out only")
  func linkWhileLocked() async {
    let h = harness(signedIn: false, replies: [.json(200), .json(200, GoTrueSamples.session())], locked: true)
    await h.gate.apply(await h.sessions.state)
    h.gate.signIn.email = "person@example.com"
    await h.gate.signIn.sendEmail()
    #expect(await h.gate.handle(url: Self.codeLink))
    #expect(h.transport.requests.count == 1, "only the email went out")
    #expect(await h.sessions.state == .signedOut)
    await h.gate.completeKeptSignInLink()
    #expect(await h.sessions.state == .signedOut, "still locked")

    h.lock.isLocked = false
    await h.gate.completeKeptSignInLink()
    #expect(await h.sessions.state == .signedIn(userId: GoTrueSamples.userId, email: "person@example.com"))
    await h.gate.completeKeptSignInLink()
    #expect(h.transport.requests.count == 2, "a kept link completes once")
  }

  @Test("a link that arrives while locked and signed in is dropped, even if the session ends first")
  func lockedSignedInLinkDropped() async {
    let h = harness(replies: [.json(200, GoTrueSamples.session())], locked: true)
    await h.gate.apply(await h.sessions.state)
    #expect(await h.gate.handle(url: Self.codeLink))
    await h.gate.apply(.signedOut)
    h.lock.isLocked = false
    await h.gate.completeKeptSignInLink()
    #expect(h.transport.requests.isEmpty)
  }

  @Test("a link before the session is known waits for it: dropped when signed in, completed when not")
  func linkAtLaunch() async {
    let signedIn = harness(replies: [.json(200, GoTrueSamples.session())])
    #expect(signedIn.gate.phase == .starting)
    #expect(await signedIn.gate.handle(url: Self.codeLink))
    await signedIn.gate.apply(await signedIn.sessions.state)
    #expect(signedIn.transport.requests.isEmpty)

    let signedOut = harness(signedIn: false, replies: [.json(200), .json(200, GoTrueSamples.session())])
    signedOut.gate.signIn.email = "person@example.com"
    await signedOut.gate.signIn.sendEmail()
    #expect(signedOut.gate.phase == .starting)
    #expect(await signedOut.gate.handle(url: Self.codeLink))
    #expect(await signedOut.sessions.state == .signedOut, "kept until the session is known")
    await signedOut.gate.apply(await signedOut.sessions.state)
    #expect(await signedOut.sessions.state == .signedIn(userId: GoTrueSamples.userId, email: "person@example.com"))
  }

  @Test("one build, both shapes: today's nett:// link and the branded universal link each sign in")
  func bothShapes() async throws {
    for link in [Self.codeLink, Self.hashLink] {
      let h = harness(signedIn: false, replies: [.json(200, "{}"), .json(200, GoTrueSamples.session())])
      await h.gate.apply(await h.sessions.state)
      h.gate.signIn.email = "person@example.com"
      await h.gate.signIn.sendEmail()
      #expect(await h.gate.handle(url: link))
      #expect(await h.sessions.state == .signedIn(userId: GoTrueSamples.userId, email: "person@example.com"), "\(link)")
      #expect(h.gate.signIn.linkError == nil)
    }
  }

  @Test("a sign-in link asked for on the web (no via=app) is said in words; no request, no session")
  func webLink() async throws {
    let h = harness(signedIn: false, replies: [.json(200, "{}")])
    await h.gate.apply(await h.sessions.state)
    h.gate.signIn.email = "person@example.com"
    await h.gate.signIn.sendEmail()
    let web = try #require(URL(string: "https://nettledger.com/auth/confirm?token_hash=h1&type=email"))
    #expect(await h.gate.handle(url: web), "never routed as a deep link")
    #expect(h.gate.signIn.linkError == AuthError.linkForWeb.message)
    #expect(h.transport.requests.count == 1)
    #expect(await h.sessions.state == .signedOut)
  }

  @Test("a universal link that signs in another address is signed out at once and refused")
  func tokenHashEmailMismatch() async throws {
    let attacker = GoTrueSamples.session(access: "attacker-access", email: "attacker@example.com")
    let h = harness(signedIn: false, replies: [.json(200), .json(200, attacker), .json(204)])
    await h.gate.apply(await h.sessions.state)
    h.gate.signIn.email = "person@example.com"
    await h.gate.signIn.sendEmail()
    #expect(await h.gate.handle(url: Self.hashLink))
    #expect(await h.sessions.state == .signedOut)
    #expect(h.gate.signIn.linkError == AuthError.linkFromAnotherDevice.message)
    let logout = try #require(h.transport.requests.last)
    #expect(logout.url?.path().hasSuffix("/logout") == true)
    #expect(logout.value(forHTTPHeaderField: "Authorization") == "Bearer attacker-access")
  }

  @Test("this iPhone's own universal link signs in, on either host, and offers a passkey", arguments: [
    "https://nettledger.com/auth/confirm?token_hash=h1&type=email&via=app",
    "https://nett-ledger.vercel.app/auth/confirm?token_hash=h1&type=email&via=app",
  ])
  func tokenHashOwnLink(link: String) async throws {
    let h = harness(signedIn: false, replies: [.json(200), .json(200, GoTrueSamples.session())])
    await h.gate.apply(await h.sessions.state)
    h.gate.signIn.email = "person@example.com"
    await h.gate.signIn.sendEmail()
    #expect(await h.gate.handle(url: try #require(URL(string: link))))
    #expect(await h.sessions.state == .signedIn(userId: GoTrueSamples.userId, email: "person@example.com"))
    await h.gate.apply(await h.sessions.state)
    #expect(h.gate.passkeyOffer.phase == .offer)
  }

  @Test("with the lock up the universal link waits; once unlocked it completes, once")
  func codeModeLinkWhileLocked() async {
    let h = harness(
      signedIn: false, replies: [.json(200), .json(200, GoTrueSamples.session())], locked: true)
    await h.gate.apply(await h.sessions.state)
    h.gate.signIn.email = "person@example.com"
    await h.gate.signIn.sendEmail()
    #expect(await h.gate.handle(url: Self.hashLink))
    #expect(h.transport.requests.count == 1, "only the email went out")
    await h.gate.completeKeptSignInLink()
    #expect(await h.sessions.state == .signedOut, "still locked")
    h.lock.isLocked = false
    await h.gate.completeKeptSignInLink()
    #expect(await h.sessions.state == .signedIn(userId: GoTrueSamples.userId, email: "person@example.com"))
    await h.gate.completeKeptSignInLink()
    #expect(h.transport.requests.count == 2)
  }

  @Test("another email's link (a password reset, an invite) is said in words; no request, no session")
  func otherEmailLink() async throws {
    let h = harness(signedIn: false, replies: [.json(200)])
    await h.gate.apply(await h.sessions.state)
    h.gate.signIn.email = "person@example.com"
    await h.gate.signIn.sendEmail()
    let recovery = try #require(URL(string: "https://nett-ledger.vercel.app/auth/confirm?token_hash=h1&type=recovery&via=app"))
    #expect(await h.gate.handle(url: recovery), "never routed as a deep link")
    #expect(h.gate.signIn.linkError == AuthError.linkNotForSignIn.message)
    #expect(h.transport.requests.count == 1)
    #expect(await h.sessions.state == .signedOut)
  }

  @Test("a typed code signs in and offers a passkey once the profile is known; not in the demo")
  func codeSignInOffersPasskey() async {
    let replies = [RecordingTransport.Reply.json(200), .json(200, GoTrueSamples.session())]
    let h = harness(profile: Shell.profile(userId: GoTrueSamples.userId), signedIn: false, replies: replies)
    await h.gate.apply(await h.sessions.state)
    h.gate.signIn.email = "person@example.com"
    await h.gate.signIn.sendEmail()
    h.gate.signIn.code = "000000"
    await h.gate.signIn.verifyCode()
    #expect(h.gate.passkeyOffer.phase == .hidden, "not before the profile is known")
    await h.gate.apply(await h.sessions.state)
    #expect(h.gate.passkeyOffer.phase == .offer)

    let demo = harness(
      profile: Shell.profile(userId: GoTrueSamples.userId, isDemo: true), signedIn: false, replies: replies)
    await demo.gate.apply(await demo.sessions.state)
    demo.gate.signIn.email = "person@example.com"
    await demo.gate.signIn.sendEmail()
    demo.gate.signIn.code = "000000"
    await demo.gate.signIn.verifyCode()
    await demo.gate.apply(await demo.sessions.state)
    #expect(demo.gate.passkeyOffer.phase == .hidden)
  }

  @Test("a session applied before the code check returns still gets the offer")
  func codeSignInOfferEitherOrder() async {
    let h = harness(
      profile: Shell.profile(userId: GoTrueSamples.userId), signedIn: false,
      replies: [.json(200), .json(200, GoTrueSamples.session())])
    await h.gate.apply(await h.sessions.state)
    h.gate.signIn.email = "person@example.com"
    await h.gate.signIn.sendEmail()
    h.gate.signIn.code = "000000"
    // The session stream may deliver the sign-in to the gate before the model hears back.
    await h.gate.apply(.signedIn(userId: GoTrueSamples.userId, email: "person@example.com"))
    #expect(h.gate.phase == .onboarding)
    await h.gate.signIn.verifyCode()
    #expect(h.gate.passkeyOffer.phase == .offer)
  }

  @Test("a passkey sign-in never offers one")
  func noOfferAfterPasskey() async {
    let h = harness()
    await h.gate.apply(await h.sessions.state)
    #expect(h.gate.passkeyOffer.phase == .hidden)
  }

  @Test("sign out: revoke the device, forget the session and the device item, reload widgets, show sign-in")
  func signOut() async throws {
    let h = harness(replies: [.json(204)])
    await h.gate.apply(await h.sessions.state)
    await h.gate.waitForDeviceSetup()
    let device = try #require(try h.deviceStore.load())
    await h.pending.save(EmailSignInRequest(email: "person@example.com", pkce: PKCE(verifier: "v")))
    await h.gate.signOut()
    #expect(h.gate.phase == .signedOut)
    #expect(h.gate.signOutNotice == nil)
    #expect(await h.sessions.state == .signedOut)
    #expect(try h.deviceStore.load() == nil)
    await #expect(throws: AuthError.linkFromAnotherDevice, "an email link on its way is forgotten") {
      try await h.pending.current()
    }
    #expect(h.widgetReloads.next() == 2, "reloaded once by sign-out")
    let devices = try await h.api.devices()
    #expect(devices.first { $0.id == device.deviceId }?.revokedAt != nil)
  }

  @Test("sign out offline still signs out, and says the iPhone may still be listed")
  func signOutOffline() async throws {
    let h = harness(replies: [.json(204)])
    await h.gate.apply(await h.sessions.state)
    await h.gate.waitForDeviceSetup()
    await h.api.failNext(with: .offline)
    await h.gate.signOut()
    #expect(h.gate.phase == .signedOut)
    #expect(try h.deviceStore.load() == nil)
    #expect(h.gate.signOutNotice?.contains("remove it under Devices") == true)
  }

  @Test("sign-out lets a committed manual Start revoke its device before ending the session")
  func signOutDuringManualCaptureStart() async throws {
    let created = TestGate()
    let deliver = TestGate()
    let h = harness(error: .offline, replies: [.json(204)], makeRegistrar: { api, store, sessions in
      DeviceRegistrar(
        store: store, sessions: sessions, listDevices: { [] },
        createDevice: { name in
          let device = try await api.createDevice(name: name)
          await created.open()
          await deliver.wait()
          return .init(id: device.item.id, token: Shell.usableToken("a"))
        },
        revokeDevice: { id in
          _ = try await sessions.validAccessToken()
          try await api.revokeDevice(id: id)
        })
    })
    await h.gate.apply(await h.sessions.state)
    let existing = Set(try await h.api.devices().map(\.id))
    let starting = Task { try? await h.capture.start(userId: Shell.userId) }
    await created.wait()
    let signingOut = Task { await h.gate.signOut() }
    while await h.sessions.activeLocalSession(userId: Shell.userId) != nil { await Task.yield() }
    await deliver.open()
    await signingOut.value

    #expect(await starting.value == nil)
    #expect(await h.sessions.state == .signedOut)
    #expect(try h.deviceStore.load() == nil)
    let added = try await h.api.devices().filter { !existing.contains($0.id) }
    #expect(added.count == 1 && added.first?.revokedAt != nil)
  }

  @Test("refused refresh during sign-out still stops local text forwarding and clears its link")
  func signOutAfterRefusedRefresh() async throws {
    let app = RecordingTransport([])
    let h = harness(replies: [.json(400, #"{"error":"invalid_grant"}"#)], signOutTransport: app)
    await h.gate.apply(await h.sessions.state)
    await h.gate.waitForDeviceSetup()
    try #require(try h.deviceStore.load() != nil)
    clock.advance(by: 3_600)
    await h.pending.save(EmailSignInRequest(email: "sample@example.invalid", pkce: PKCE(verifier: "old")))
    await h.gate.signOut()

    #expect(h.transport.requests.count == 1)
    #expect(app.requests.isEmpty, "refresh was refused before device revocation")
    #expect(await h.sessions.state == .signedOut)
    #expect(try h.deviceStore.load() == nil)
    #expect(await h.pending.active() == nil)
    #expect(h.widgetReloads.next() == 2)
    #expect(h.gate.signOutNotice?.contains("remove it under Devices") == true)
  }

  @Test("a late logout reply preserves a new email sign-in still waiting for its code")
  func logoutDuringNextEmailSignIn() async {
    let logout = TestGate()
    let arrived = TestGate()
    let auth = RecordingTransport { request in
      if request.url?.path().hasSuffix("/logout") == true {
        await arrived.open()
        await logout.wait()
        return .empty(204)
      }
      return .json(200)
    }
    let h = harness(authTransport: auth)
    await h.gate.apply(await h.sessions.state)
    let signingOut = Task { await h.gate.signOut() }
    await arrived.wait()
    h.gate.signIn.email = "next@example.invalid"
    await h.gate.signIn.sendEmail()
    h.gate.signIn.code = "123"
    await logout.open()
    await signingOut.value

    #expect(h.gate.signIn.stage == .sent(email: "next@example.invalid"))
    #expect(h.gate.signIn.code == "123")
    #expect(await h.pending.active()?.email == "next@example.invalid")
  }

  @Test("capture stops before remote revocation even if the refresh ends and a demo signs in")
  func captureDisabledBeforeRevocation() async throws {
    let arrived = TestGate()
    let resume = TestGate()
    let app = RecordingTransport { _ in
      await arrived.open()
      await resume.wait()
      return .json(503)
    }
    let h = harness(replies: [.json(400, #"{"error":"invalid_grant"}"#)], signOutTransport: app)
    await h.gate.apply(await h.sessions.state)
    await h.gate.waitForDeviceSetup()
    try #require(try h.deviceStore.load() != nil)

    let signingOut = Task { await h.gate.signOut() }
    await arrived.wait()
    #expect(try h.deviceStore.load() == nil, "the intent cannot keep using the old token")
    _ = try? await h.sessions.forceRefresh()
    await h.gate.apply(await h.sessions.state)
    #expect(h.gate.phase != .signedOut, "new forms wait until local sign-out is ready")
    h.source.set(Shell.profile(userId: Shell.otherUser, isDemo: true))
    try await h.sessions.signIn(Shell.session(userId: Shell.otherUser, clock: clock))
    await h.gate.apply(await h.sessions.state)
    await resume.open()
    await signingOut.value
    await h.gate.waitForDeviceSetup()

    #expect(h.gate.isDemo)
    #expect(h.gate.userId == Shell.otherUser)
    #expect(try h.deviceStore.load() == nil)
  }

  @Test("sign-out clears the Shortcut token while automatic setup is waiting on its device list")
  func captureDisabledBeforeSetupReturns() async throws {
    let listing = TestGate()
    let deliver = TestGate()
    let h = harness(replies: [.json(204)], beforeDeviceList: {
      await listing.open()
      await deliver.wait()
    })
    let devices = try await h.api.devices()
    let device = try #require(devices.first { $0.revokedAt == nil })
    try h.deviceStore.save(
      StoredDevice(deviceId: device.id, token: Shell.usableToken("a"), userId: Shell.userId, name: device.name))
    await h.gate.apply(await h.sessions.state)
    await listing.wait()

    let signingOut = Task { await h.gate.signOut() }
    while await h.sessions.activeLocalSession(userId: Shell.userId) != nil { await Task.yield() }
    let tokenWhileListing = try? h.deviceStore.load()
    await deliver.open()
    await signingOut.value

    #expect(tokenWhileListing == nil)
    #expect(h.gate.phase == .signedOut)
    #expect(try h.deviceStore.load() == nil)
    #expect(try await h.api.devices().first { $0.id == device.id }?.revokedAt != nil)
  }

  @Test("the email form stays closed during setup cleanup after a rejected refresh")
  func emailFormWaitsForDeviceSetup() async {
    let arrived = TestGate()
    let resume = TestGate()
    let h = harness(
      replies: [.json(400, #"{"error":"invalid_grant"}"#), .json(200)],
      beforeDeviceList: {
        await arrived.open()
        await resume.wait()
      })
    await h.gate.apply(await h.sessions.state)
    await arrived.wait()
    await h.pending.save(EmailSignInRequest(email: "first@example.invalid", pkce: PKCE(verifier: "old")))
    let signingOut = Task { await h.gate.signOut() }
    while !h.gate.isSigningOut { await Task.yield() }
    _ = try? await h.sessions.forceRefresh()
    await h.gate.apply(await h.sessions.state)
    let formOpenedEarly = h.gate.phase == .signedOut
    if formOpenedEarly {
      h.gate.signIn.email = "next@example.invalid"
      await h.gate.signIn.sendEmail()
    }
    await resume.open()
    await signingOut.value
    #expect(!formOpenedEarly)
    #expect(h.gate.phase == .signedOut)
    if !formOpenedEarly {
      h.gate.signIn.email = "next@example.invalid"
      await h.gate.signIn.sendEmail()
    }
    #expect(await h.pending.active()?.email == "next@example.invalid")
  }

  @Test("deletion cleanup does not take over a new email-code form", arguments: [false, true])
  func deletionDuringNextEmailSignIn(_ confirmed: Bool) async throws {
    let h = harness(replies: [.json(200)])
    await h.gate.apply(await h.sessions.state)
    let owner = try #require(await h.gate.activeSession())
    let context = try #require(await h.gate.deletionContext(session: owner))
    let key = PreferenceKeys.aiNoticeDismissed(userId: owner.userId)
    h.preferences.set("sample-version", for: key)

    await h.sessions.signOutLocally()
    await h.gate.apply(await h.sessions.state)
    h.gate.signIn.email = "next@example.invalid"
    await h.gate.signIn.sendEmail()
    h.gate.signIn.code = "123"
    await h.gate.accountDeletionEnded(confirmed ? .deleted(filesLeft: false) : .signedOut, context: context)

    #expect(h.gate.signIn.stage == .sent(email: "next@example.invalid"))
    #expect(h.gate.signIn.code == "123")
    #expect(await h.pending.active()?.email == "next@example.invalid")
    #expect(h.gate.deletedAccount == nil, "leave the new person's code screen visible")
    #expect(try h.deviceStore.load() == nil)
    #expect(h.preferences.value(key) == (confirmed ? nil : "sample-version"))
  }

  @Test("a setup save finishing after deletion cannot recreate progress", arguments: [false, true])
  func lateSetupAfterDeletion(_ replay: Bool) async throws {
    let arrived = TestGate()
    let resume = TestGate()
    let h = harness(afterProfileWrite: {
      await arrived.open()
      await resume.wait()
    })
    let key = PreferenceKeys.onboarding(userId: Shell.userId)
    let write: Task<Void, Never>
    if replay {
      h.preferences.set(OnboardingLocalState(continued: [.accounts]), for: key)
      write = Task { await h.gate.apply(await h.sessions.state) }
    } else {
      await h.gate.apply(await h.sessions.state)
      let setup = try #require(h.gate.onboarding)
      write = Task { await setup.continueStep() }
    }
    await arrived.wait()
    guard let session = await h.gate.activeSession(),
      let context = await h.gate.deletionContext(session: session)
    else {
      await resume.open()
      await write.value
      Issue.record("Expected the initiating account to still be available")
      return
    }
    await h.gate.accountDeletionEnded(.deleted(filesLeft: false), context: context)
    #expect(h.preferences.value(key) == nil)
    await resume.open()
    await write.value
    #expect(h.preferences.value(key) == nil)
    #expect(h.gate.phase == .signedOut)
  }

  @Test("an earlier logout reply cannot clear the new sign-in", arguments: [false, true])
  func logoutAfterReplacement(_ sameAccount: Bool) async throws {
    let logout = TestGate()
    let transport = RecordingTransport { _ in
      await logout.wait()
      return .empty(204)
    }
    let h = harness(authTransport: transport)
    await h.gate.apply(await h.sessions.state)
    await h.gate.waitForDeviceSetup()
    let signingOut = Task { await h.gate.signOut() }
    while transport.requests.isEmpty { await Task.yield() }

    let nextUser = sameAccount ? Shell.userId : Shell.otherUser
    var replacement = Shell.session(userId: nextUser, clock: clock)
    replacement.accessToken = "new-access"
    try await h.sessions.signIn(replacement)
    h.source.set(Shell.profile(userId: nextUser))
    await h.gate.apply(.signedOut)
    await h.gate.apply(await h.sessions.state)
    await h.gate.waitForDeviceSetup()
    await h.pending.save(EmailSignInRequest(email: "new@example.invalid", pkce: PKCE(verifier: "new")))
    let device = try h.deviceStore.load()
    let reloadsBefore = h.widgetReloads.next()
    await logout.open()
    await signingOut.value

    #expect(h.gate.userId == nextUser && h.gate.phase != .signedOut)
    #expect(await h.sessions.currentSession == replacement)
    #expect(device != nil)
    #expect(try h.deviceStore.load() == device)
    #expect(await h.pending.active()?.email == "new@example.invalid")
    #expect(h.widgetReloads.next() == reloadsBefore + 1, "no widget refresh after the old reply")
  }

  @Test("a session ended by the guard says so on sign-in")
  func sessionEnded() async {
    let h = harness()
    await h.gate.apply(await h.sessions.state)
    h.gate.sessionEnded()
    await h.gate.apply(.signedOut)
    #expect(h.gate.phase == .signedOut)
    #expect(h.gate.signOutNotice == "Your session ended. Sign in again.")
    await h.gate.apply(.signedIn(userId: Shell.userId, email: nil))
    #expect(h.gate.signOutNotice == nil)
  }

  @Test("after Delete account: the account lets go of this iPhone with no call to Auth or the API")
  func accountDeleted() async throws {
    let h = harness()
    await h.gate.apply(await h.sessions.state)
    await h.gate.waitForDeviceSetup()
    #expect(try h.deviceStore.load() != nil)
    let other = "someone-else"
    h.preferences.set("ab12", for: PreferenceKeys.registeredPushToken)
    h.preferences.set("cd34", for: PreferenceKeys.pendingPushRemoval)
    h.preferences.set(AppLockSettings(isEnabled: true), for: PreferenceKeys.appLock(userId: Shell.userId))
    h.preferences.set(true, for: PreferenceKeys.appLockAsked(userId: Shell.userId))
    h.preferences.set(OnboardingLocalState(), for: PreferenceKeys.onboarding(userId: Shell.userId))
    h.preferences.set(true, for: PreferenceKeys.captureStopped(userId: Shell.userId))
    h.preferences.set(true, for: PreferenceKeys.captureStopped(userId: other))
    h.preferences.set(AIDisclosure.current.version, for: PreferenceKeys.aiNoticeDismissed(userId: Shell.userId))
    h.preferences.set(AIDisclosure.current.version, for: PreferenceKeys.aiNoticeDismissed(userId: other))
    await h.pending.save(EmailSignInRequest(email: "person@example.com", pkce: PKCE(verifier: "v")))
    let authCalls = h.transport.requests.count
    let apiCalls = await h.api.calls

    let subject = try #require(await h.sessions.identity)
    let context = try #require(await h.gate.deletionContext(session: subject))
    await h.gate.accountDeletionEnded(.deleted(filesLeft: true), context: context)

    #expect(h.gate.phase == .signedOut)
    #expect(h.gate.deletedAccount == DeletedAccount(filesLeft: true))
    #expect(h.gate.signOutNotice == nil)
    #expect(await h.sessions.state == .signedOut)
    #expect(h.transport.requests.count == authCalls, "no call to Auth: every session ended with the account")
    #expect(await h.api.calls == apiCalls, "no call to the API: the device and push token went with step 1")
    #expect(try h.deviceStore.load() == nil)
    #expect(h.preferences.value(PreferenceKeys.registeredPushToken) == nil)
    #expect(h.preferences.value(PreferenceKeys.pendingPushRemoval) == "cd34", "another account's removal stays")
    #expect(h.preferences.value(PreferenceKeys.appLock(userId: Shell.userId)) == nil)
    #expect(h.preferences.value(PreferenceKeys.appLockAsked(userId: Shell.userId)) == nil)
    #expect(h.preferences.value(PreferenceKeys.onboarding(userId: Shell.userId)) == nil)
    #expect(h.preferences.value(PreferenceKeys.captureStopped(userId: Shell.userId)) == nil)
    #expect(h.preferences.value(PreferenceKeys.captureStopped(userId: other)) == true, "only this account's choices")
    #expect(h.preferences.value(PreferenceKeys.aiNoticeDismissed(userId: Shell.userId)) == nil)
    #expect(
      h.preferences.value(PreferenceKeys.aiNoticeDismissed(userId: other)) == AIDisclosure.current.version,
      "another account's Not now stays")
    await #expect(throws: AuthError.linkFromAnotherDevice, "an email link on its way is forgotten") {
      try await h.pending.current()
    }
    #expect(h.widgetReloads.next() == 2, "the snapshot went (reloaded once)")

    h.gate.dismissDeletedAccount()
    #expect(h.gate.deletedAccount == nil && h.gate.phase == .signedOut)
  }

  @Test("deleted after the guard already signed out: says deleted, not 'session ended'")
  func accountDeletedAfterGuard() async throws {
    let h = harness()
    let subject = try #require(await h.sessions.identity)
    await h.gate.apply(await h.sessions.state)
    await h.pending.save(EmailSignInRequest(email: "sample@example.invalid", pkce: PKCE(verifier: "earlier")))
    let context = try #require(await h.gate.deletionContext(session: subject))
    h.gate.sessionEnded()
    await h.sessions.signOutLocally()
    await h.gate.apply(.signedOut)
    await h.gate.accountDeletionEnded(.deleted(filesLeft: false), context: context)
    #expect(h.gate.phase == .signedOut)
    #expect(h.gate.deletedAccount == DeletedAccount(filesLeft: false))
    #expect(h.gate.signOutNotice == nil)
    #expect(await h.pending.active() == nil)
  }

  @Test("Delete account refused for an ended session: signed out locally, saying it was probably deleted")
  func accountMayBeDeleted() async throws {
    let h = harness()
    await h.gate.apply(await h.sessions.state)
    await h.gate.waitForDeviceSetup()
    h.preferences.set("ab12", for: PreferenceKeys.registeredPushToken)
    h.preferences.set(true, for: PreferenceKeys.captureStopped(userId: Shell.userId))
    let authCalls = h.transport.requests.count
    let apiCalls = await h.api.calls

    let subject = try #require(await h.sessions.identity)
    let context = try #require(await h.gate.deletionContext(session: subject))
    await h.gate.accountDeletionEnded(.signedOut, context: context)

    #expect(h.gate.phase == .signedOut)
    #expect(h.gate.signOutNotice == AppGateModel.mayBeDeletedMessage)
    #expect(h.gate.signOutNotice?.hasPrefix("You’re signed out. Your account was deleted or is being deleted") == true)
    #expect(h.gate.deletedAccount == nil, "not known to be deleted: sign-in, not the deleted screen")
    #expect(await h.sessions.state == .signedOut)
    #expect(h.transport.requests.count == authCalls, "no /logout")
    #expect(await h.api.calls == apiCalls)
    #expect(try h.deviceStore.load() == nil)
    #expect(h.preferences.value(PreferenceKeys.registeredPushToken) == nil)
    #expect(
      h.preferences.value(PreferenceKeys.captureStopped(userId: Shell.userId)) == true,
      "the account may still exist: its choices stay")
  }

  @Test("the next sign-in clears the deleted screen")
  func deletedThenSignIn() async throws {
    let h = harness()
    let subject = try #require(await h.sessions.identity)
    await h.gate.apply(await h.sessions.state)
    let context = try #require(await h.gate.deletionContext(session: subject))
    await h.gate.accountDeletionEnded(.deleted(filesLeft: false), context: context)
    await h.gate.apply(.signedIn(userId: "a-new-account", email: nil))
    #expect(h.gate.deletedAccount == nil)
  }

  @Test("late deletion results only affect the originating account's preferences", arguments: [false, true])
  func deletionAfterReplacement(_ confirmed: Bool) async throws {
    let h = harness()
    await h.gate.apply(await h.sessions.state)
    await h.gate.waitForDeviceSetup()
    let owner = try #require(await h.sessions.identity)
    let context = try #require(await h.gate.deletionContext(session: owner))
    let replacement = Shell.session(userId: Shell.otherUser, clock: clock)
    h.source.set(Shell.profile(userId: replacement.userId))
    try await h.sessions.signIn(replacement)
    await h.gate.apply(await h.sessions.state)
    await h.gate.waitForDeviceSetup()
    let device = try h.deviceStore.load()
    h.preferences.set("replacement-push", for: PreferenceKeys.registeredPushToken)
    h.preferences.set("first-version", for: PreferenceKeys.aiNoticeDismissed(userId: owner.userId))
    h.preferences.set("second-version", for: PreferenceKeys.aiNoticeDismissed(userId: replacement.userId))
    await h.pending.save(EmailSignInRequest(email: "replacement@example.invalid", pkce: PKCE(verifier: "replacement")))

    await h.gate.accountDeletionEnded(confirmed ? .deleted(filesLeft: false) : .signedOut, context: context)

    #expect(await h.sessions.currentSession == replacement)
    #expect(h.gate.userId == replacement.userId)
    #expect(h.gate.deletedAccount == nil)
    #expect(h.gate.signOutNotice == nil)
    #expect(try h.deviceStore.load() == device)
    #expect(h.preferences.value(PreferenceKeys.registeredPushToken) == "replacement-push")
    #expect(h.preferences.value(PreferenceKeys.aiNoticeDismissed(userId: replacement.userId)) == "second-version")
    #expect(h.preferences.value(PreferenceKeys.aiNoticeDismissed(userId: owner.userId)) == (confirmed ? nil : "first-version"))
    #expect(await h.pending.active()?.email == "replacement@example.invalid")
    #expect(h.widgetReloads.next() == 1)
  }

  @Test("closing an old disclosure after deletion cannot recreate its preference")
  func lateNoticeAfterDeletion() async throws {
    let h = harness()
    await h.gate.apply(await h.sessions.state)
    await h.gate.waitForDeviceSetup()
    let owner = try #require(await h.sessions.identity)
    let context = try #require(await h.gate.deletionContext(session: owner))
    var profile = Shell.profile()
    profile.aiEnabled = true
    profile.aiConsented = false
    profile.aiDisclosureVersion = AIDisclosure.current.version
    let notice = AINoticeModel(api: h.api, preferences: h.preferences, session: owner)
    notice.open(profile)
    try #require(notice.sheet != nil)

    await h.gate.accountDeletionEnded(.deleted(filesLeft: false), context: context)
    await h.gate.closeNotice(notice)

    #expect(notice.sheet == nil)
    #expect(h.preferences.value(PreferenceKeys.aiNoticeDismissed(userId: owner.userId)) == nil)
  }

  @Test("a confirmed deletion also forgets a later sign-in to the deleted account")
  func confirmedDeletionAfterSameAccountSignsIn() async throws {
    let h = harness()
    await h.gate.apply(await h.sessions.state)
    let owner = try #require(await h.sessions.identity)
    let context = try #require(await h.gate.deletionContext(session: owner))
    await h.sessions.signOutLocally()
    await h.gate.apply(.signedOut)
    try await h.sessions.signIn(Shell.session(clock: clock))
    await h.gate.apply(await h.sessions.state)
    let newSession = try #require(await h.sessions.identity)
    #expect(newSession != owner && newSession.userId == owner.userId)
    var profile = Shell.profile()
    profile.aiEnabled = true
    profile.aiConsented = false
    profile.aiDisclosureVersion = AIDisclosure.current.version
    let notice = AINoticeModel(api: h.api, preferences: h.preferences, session: newSession)
    notice.open(profile)
    try #require(notice.sheet != nil)

    await h.gate.accountDeletionEnded(.deleted(filesLeft: false), context: context)
    await h.gate.closeNotice(notice)
    #expect(h.preferences.value(PreferenceKeys.aiNoticeDismissed(userId: owner.userId)) == nil)
    #expect(await h.sessions.state == .signedOut)
    await #expect(throws: KeychainError.sessionDiscarded) {
      try await h.sessions.signIn(Shell.session(clock: clock))
    }
  }

  @Test("a delayed session-ended notification preserves the result of an ambiguous deletion")
  func guardCallbackAfterDeletion() async throws {
    let h = harness()
    await h.gate.apply(await h.sessions.state)
    let owner = try #require(await h.sessions.identity)
    let context = try #require(await h.gate.deletionContext(session: owner))
    await h.sessions.signOutLocally()
    await h.gate.accountDeletionEnded(.signedOut, context: context)
    #expect(!h.gate.sessionEnded())
    #expect(h.gate.signOutNotice == AppGateModel.mayBeDeletedMessage)
  }

  @Test("run() follows the session manager's states")
  func run() async {
    let h = harness(signedIn: false)
    let task = Task { await h.gate.run() }
    defer { task.cancel() }
    while h.gate.phase == .starting { await Task.yield() }
    #expect(h.gate.phase == .signedOut)
    try? await h.sessions.signIn(Shell.session(clock: clock))
    while h.gate.phase == .signedOut || h.gate.phase == .loading { await Task.yield() }
    #expect(h.gate.phase == .onboarding)
  }
}

@Suite("Shell: the session guard")
@MainActor
struct SessionGuardTests {
  let clock = TestClock()

  @Test("only a refused session ends it")
  func decision() {
    #expect(SessionGuard.endsSession(APIError.unauthorized))
    #expect(!SessionGuard.endsSession(APIError.offline))
    // The server missing or unreachable (not deployed, a gateway error, an Auth outage) is never a sign-out.
    #expect(!SessionGuard.endsSession(APIError.serviceUnavailable))
    #expect(!SessionGuard.endsSession(APIError.permissionDenied("demo")))
    #expect(!SessionGuard.endsSession(CancellationError()))
    #expect(!SessionGuard.endsSession(AuthError.unauthorized))
  }

  func setup(appGroupURL: URL? = nil) -> (SessionGuard, SessionManager, Counter, Counter) {
    let (_, sessions, _, _) = Shell.auth([.json(204)], clock: clock)
    let reloads = Counter()
    let directory = appGroupURL ?? FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    let sessionGuard = SessionGuard(
      sessions: sessions, snapshots: WidgetSnapshotWriter(directory: directory, reload: { _ = reloads.next() }))
    let ended = Counter()
    sessionGuard.onEnded = { _ = ended.next() }
    return (sessionGuard, sessions, reloads, ended)
  }

  @Test("a 401 on Delete account is left to its screen: the guard neither signs out nor says the session ended")
  func deleteAccountUnguarded() async throws {
    let (sessionGuard, sessions, _, ended) = setup()
    let base = ScriptedAPI()
    await base.fail("deleteAccount", with: APIError.unauthorized)
    let api = GuardedNettAPI(base: base, sessions: sessions, guard: sessionGuard)
    let before = await sessions.currentSession
    await #expect(throws: APIError.unauthorized) {
      try await api.deleteAccount(DeleteAccountInput(confirmation: "delete my account"))
    }
    #expect(before != nil)
    #expect(await sessions.currentSession == before, "still signed in until the gate signs out locally")
    #expect(ended.next() == 1, "never ended by the guard")
  }

  @Test("a 401 for the person still signed in signs out locally, drops the snapshot, keeps the device")
  func ends() async throws {
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    try SharedFileStore<JSONValue>(directory: directory, fileName: SharedFileName.snapshot).write(.object([:]))
    let (sessionGuard, sessions, reloads, ended) = setup(appGroupURL: directory)
    let subject = try #require(await sessions.identity)
    #expect(await sessionGuard.check(APIError.unauthorized, startedAs: subject))
    #expect(await sessions.state == .signedOut)
    #expect(SharedFileStore<JSONValue>(directory: directory, fileName: SharedFileName.snapshot).read() == nil)
    #expect(reloads.next() == 2)
    #expect(ended.next() == 2)
  }

  @Test("a 401 for an earlier sign-in by the same person preserves the new session")
  func ignored() async throws {
    let (sessionGuard, sessions, _, ended) = setup()
    let earlier = try #require(await sessions.identity)
    try await sessions.signIn(Shell.session(clock: clock))
    let active = try #require(await sessions.identity)
    #expect(!(await sessionGuard.check(APIError.unauthorized, startedAs: earlier)))
    #expect(!(await sessionGuard.check(APIError.unauthorized, startedAs: nil)))
    #expect(!(await sessionGuard.check(APIError.offline, startedAs: active)))
    #expect(await sessions.state != .signedOut)
    await sessions.signOut()
    #expect(!(await sessionGuard.check(APIError.unauthorized, startedAs: active)))
    #expect(ended.next() == 1, "never ended")
  }

  @Test("the guarded API passes results and errors through, and ends the session on a 401")
  func guardedAPI() async throws {
    let (sessionGuard, sessions, _, ended) = setup()
    let mock = MockNettAPI(now: clock.date)
    let api = GuardedNettAPI(base: mock, sessions: sessions, guard: sessionGuard)
    #expect(try await api.me().userId == SampleData.startingProfile.userId)

    await mock.failNext(with: .offline)
    await #expect(throws: APIError.offline) { try await api.rules() }
    #expect(await sessions.state != .signedOut)

    await mock.failNext(with: .unauthorized)
    await #expect(throws: APIError.unauthorized) { try await api.home(queueLimit: nil) }
    #expect(await sessions.state == .signedOut)
    #expect(ended.next() == 2)
  }

  @Test("services guarded by it keep everything but the API")
  func guardedServices() {
    let services = AppServices.preview(api: MockNettAPI())
    let sessionGuard = SessionGuard(sessions: services.sessions, snapshots: WidgetSnapshotWriter(directory: nil, reload: {}))
    let guarded = services.guarded(by: sessionGuard)
    #expect(guarded.api is GuardedNettAPI)
    #expect(guarded.sessions === services.sessions)
    #expect(guarded.config == services.config)
  }
}
