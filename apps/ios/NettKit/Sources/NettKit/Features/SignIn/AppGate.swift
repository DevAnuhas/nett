import Foundation
import Observation

/// What the app shows, decided from the session (docs/ios/ARCHITECTURE.md §3, §10.1):
/// signed out → sign in; signed in → setup while it is offered (D14 a, proposed), else the tabs.
/// It also does what follows a sign-in: the profile, this iPhone's ingest device (§5), the passkey
/// offer after an email sign-in (§3.1). And sign-out, in the §3.3 order.
@MainActor
@Observable
public final class AppGateModel {
  public enum Phase: Equatable, Sendable {
    /// Before the session store has answered (a moment at launch).
    case starting
    case signedOut
    /// Signed in; the profile is on its way.
    case loading
    case onboarding
    case ready
  }

  public private(set) var phase: Phase = .starting
  public private(set) var userId: String?
  public private(set) var email: String?
  /// Nil until loaded, or when it could not be (offline): the tabs still open.
  public private(set) var profile: ProfileView?
  public private(set) var profileError: String?
  public private(set) var onboarding: OnboardingModel?
  /// Setup opens on "Lock Nett with Face ID?" (owner, 4 Dec 2026): someone new to the lock on this
  /// iPhone, asked once, before the setup steps (or alone when there are none left).
  public private(set) var isOfferingLock = false
  public private(set) var isSigningOut = false
  /// Said on the sign-in screen after a sign-out the server did not fully hear.
  public private(set) var signOutNotice: String?
  /// This iPhone's account was just deleted: signed out, the app says so (in place of sign-in)
  /// until "Back to sign in".
  public private(set) var deletedAccount: DeletedAccount?

  public let signIn: SignInModel
  public let passkeyOffer: PasskeyOfferModel

  private let sessions: SessionManager
  private let fetchProfile: @Sendable () async throws -> ProfileView
  private let updateProfile: @Sendable (ProfilePatch) async throws -> ProfileView
  private let capture: TextCaptureSetup
  private let preferences: Preferences
  private let signOutSequence: SignOutSequence
  private let canMakePasskeys: @MainActor () -> Bool
  private let isLocked: @MainActor () -> Bool
  /// The app lock: told who is signed in, and asked whether setup offers it.
  private let lock: AppLockModel
  private var deviceTask: Task<Void, Never>?
  private var deviceSetupUser: String?
  private var passkeyOfferPending = false
  /// A sign-in link that arrived before the session was known, or while the app lock was up.
  private var keptSignInLink: URL?

  /// `fetchProfile` is `api.me()` and `updateProfile` `api.updateMe` in the app (closures, so tests
  /// can serve any profile); `isLocked` is the app lock's state, `lock` the lock itself (who is
  /// signed in, setup's offer).
  public init(
    sessions: SessionManager, fetchProfile: @escaping @Sendable () async throws -> ProfileView,
    updateProfile: @escaping @Sendable (ProfilePatch) async throws -> ProfileView,
    signIn: SignInModel, passkeyOffer: PasskeyOfferModel,
    capture: TextCaptureSetup, preferences: Preferences, signOut: SignOutSequence,
    canMakePasskeys: @escaping @MainActor () -> Bool, isLocked: @escaping @MainActor () -> Bool,
    lock: AppLockModel
  ) {
    self.sessions = sessions
    self.fetchProfile = fetchProfile
    self.updateProfile = updateProfile
    self.signIn = signIn
    self.passkeyOffer = passkeyOffer
    self.capture = capture
    self.preferences = preferences
    signOutSequence = signOut
    self.canMakePasskeys = canMakePasskeys
    self.isLocked = isLocked
    self.lock = lock
    signIn.onEmailSignIn = { [weak self] in self?.emailSignedIn() }
  }

  public var isDemo: Bool { profile?.isDemo ?? false }

  /// Follows the session for as long as the app runs (`.task` on the root view).
  public func run() async {
    for await state in await sessions.states() {
      await apply(state)
    }
  }

  /// One session change (exposed for tests; `run()` feeds it).
  public func apply(_ state: AuthState) async {
    switch state {
    case .signedOut:
      lock.userDidChange(to: nil, restored: phase == .starting)
      userId = nil
      email = nil
      // A profile read still on its way belongs to who was signed in: it must not come back.
      profileSaves += 1
      profile = nil
      profileError = nil
      onboarding = nil
      isOfferingLock = false
      passkeyOfferPending = false
      deviceSetupUser = nil
      passkeyOffer.hide()
      phase = .signedOut
      await completeKeptSignInLink()
    case .signedIn(let id, let address):
      keptSignInLink = nil  // a link never switches accounts
      email = address
      // A refresh or a second sign-in as the same person changes nothing on screen.
      if id == userId, phase == .loading || phase == .onboarding || phase == .ready { return }
      // Before anything of theirs shows: their lock (locked if Nett opened with them and it is on).
      lock.userDidChange(to: id, restored: phase == .starting)
      userId = id
      profileSaves += 1  // a read for whoever was here before never lands
      profile = nil
      onboarding = nil
      isOfferingLock = false
      signOutNotice = nil
      deletedAccount = nil
      phase = .loading
      await loadProfile()
      guard userId == id else { return }  // signed out while the profile loaded
      decidePhase()
      evaluatePasskeyOffer()
      startDeviceSetup()
      await sendLocalOnboarding()
    }
  }

  // MARK: Links

  /// A URL the app was opened with: true when it is a sign-in link. Any app can open one, so it is
  /// completed only while signed out and unlocked: before the session is known, or while the lock
  /// is up, it waits for then; while someone is signed in it is dropped (another account goes
  /// through Sign out). `SignInService` refuses it again if it gets that far.
  public func handle(url: URL) async -> Bool {
    guard signIn.isSignInLink(url) else { return false }
    switch phase {
    case .loading, .onboarding, .ready:
      keptSignInLink = nil
    case .starting, .signedOut:
      keptSignInLink = url
      await completeKeptSignInLink()
    }
    return true
  }

  /// The lock came down or the session became known: completes the sign-in link kept for then.
  public func completeKeptSignInLink() async {
    guard !isLocked(), phase != .starting, let url = keptSignInLink else { return }
    keptSignInLink = nil
    guard phase == .signedOut else { return }
    _ = await signIn.handle(url: url)
  }

  /// An email sign-in (a code, or a link) succeeded: a passkey is offered once the profile is
  /// known (§3.1). The session may already be applied or still on its way; either order works.
  private func emailSignedIn() {
    passkeyOfferPending = true
    evaluatePasskeyOffer()
  }

  // MARK: Profile

  /// Bumped by every saved profile (`update(profile:)`): a read that started before a save finished
  /// is older than what is shown, so it is dropped (a pull to refresh racing the AI switch, say).
  private var profileSaves = 0

  private func loadProfile() async {
    let seen = profileSaves
    do {
      let read = try await fetchProfile()
      guard seen == profileSaves else { return }
      profile = read
      profileError = nil
    } catch {
      guard seen == profileSaves else { return }
      profile = nil
      profileError = APIError.userMessage(for: error)
    }
  }

  /// Pull to refresh in Settings, or after setup created something.
  public func reloadProfile() async {
    guard let id = userId else { return }
    await loadProfile()
    guard userId == id, let profile else { return }
    onboarding?.update(profile: profile)
    startDeviceSetup()
  }

  /// Settings saved the profile: keep one copy.
  public func update(profile fresh: ProfileView) {
    guard fresh.userId == userId else { return }
    profileSaves += 1
    profile = fresh
    profileError = nil
    onboarding?.update(profile: fresh)
  }

  // MARK: Onboarding

  /// Writes the setup flags (and the first step's first day) to the server (`PATCH /v1/me`); the
  /// profile it returns becomes the gate's.
  private var writeOnboarding: OnboardingModel.WriteFlags {
    let update = updateProfile
    return { [weak self] patch in
      let fresh = try await update(patch)
      await self?.update(profile: fresh)
      return fresh
    }
  }

  /// Setup progress kept on this iPhone after a failed write goes to the server now; once there,
  /// it is no longer kept here.
  private func sendLocalOnboarding() async {
    guard let profile, !profile.isDemo else { return }
    let local = OnboardingModel.progress(for: profile, preferences: preferences).local
    guard let patch = local.profilePatch(against: profile),
      let fresh = try? await writeOnboarding(patch), fresh.userId == profile.userId
    else { return }
    preferences.set(local.remaining(after: fresh), for: PreferenceKeys.onboarding(userId: fresh.userId))
  }

  private func decidePhase() {
    guard let profile else {
      phase = .ready
      return
    }
    isOfferingLock = lock.takeOffer(isDemo: profile.isDemo)
    if OnboardingModel.progress(for: profile, preferences: preferences).shouldOffer(isDemo: profile.isDemo) {
      onboarding = OnboardingModel(profile: profile, preferences: preferences, write: writeOnboarding)
      phase = .onboarding
    } else {
      onboarding = nil
      phase = isOfferingLock ? .onboarding : .ready
    }
  }

  /// "Enable Face ID" (`enable`) or "Not now" on setup's lock question. Face ID is asked only after
  /// Enable; whatever it comes to, the lock is on only after a success, and setup moves on: to its
  /// steps, or to the tabs when none are left. Returns what Face ID came to (nil for Not now).
  @discardableResult
  public func answerLockOffer(enable: Bool) async -> DeviceOwnerOutcome? {
    guard phase == .onboarding, isOfferingLock, let id = userId else { return nil }
    var outcome: DeviceOwnerOutcome?
    if enable {
      outcome = await lock.acceptOffer()
    } else {
      lock.declineOffer()
    }
    guard userId == id, phase == .onboarding else { return outcome }  // signed out meanwhile
    isOfferingLock = false
    if onboarding == nil { phase = .ready }
    return outcome
  }

  /// Setup was finished or left for later.
  public func leaveOnboarding() {
    guard phase == .onboarding else { return }
    onboarding = nil
    isOfferingLock = false
    phase = .ready
  }

  /// Settings offers setup again while a step is left (never in the demo).
  public var canReopenOnboarding: Bool {
    guard let profile, !profile.isDemo else { return false }
    let progress = OnboardingModel.progress(for: profile, preferences: preferences)
    return OnboardingStep.allCases.contains { !progress.isDone($0) }
  }

  /// "Finish setting up nett" in Settings.
  /// Shows setup again at once, and tells the server (so the web offers it again too).
  public func reopenOnboarding() async {
    guard let profile, canReopenOnboarding else { return }
    OnboardingModel.reopen(userId: profile.userId, preferences: preferences)
    onboarding = OnboardingModel(profile: profile, preferences: preferences, write: writeOnboarding)
    phase = .onboarding
    // A failed write is fine: this iPhone shows setup, and the web keeps its own choice.
    _ = try? await writeOnboarding(ProfilePatch(onboarding: OnboardingPatch(dismissed: false)))
  }

  // MARK: Delete account

  /// Delete account answered `deleted` for `id` (the person signed in when it was sent: by now a
  /// refused call may have signed this phone out already). This iPhone lets go of the account
  /// without a call (`SignOutSequence.afterAccountDeleted`), after any device setup in flight so it
  /// cannot store a device afterwards, and the signed-out screen says the account is deleted.
  /// Leaving the tabs clears the rest, as any sign-out does (the shell's phase change: open
  /// screens, Undo offers, Questions, remote notifications).
  public func accountWasDeleted(userId id: String, filesLeft: Bool) async {
    await deviceTask?.value
    await signOutSequence.afterAccountDeleted(userId: id)
    signIn.reset()
    signOutNotice = nil
    deletedAccount = DeletedAccount(filesLeft: filesLeft)
    await apply(.signedOut)
  }

  /// Said on sign-in when Delete account was refused for an ended session (draft copy).
  public static let mayBeDeletedMessage =
    "You’re signed out. Your account was deleted or is being deleted; signing in again will show whether it still exists."

  /// Delete account was refused for an ended session (401). After an answer lost on its way back,
  /// that is the account having gone with every session, but it is not known: the session could
  /// have ended another way. So this iPhone signs out with nothing sent anywhere
  /// (`SignOutSequence.signOutLocally`), keeps the account's choices in case it still exists, and
  /// sign-in says what probably happened.
  public func accountMayBeDeleted() async {
    await deviceTask?.value
    await signOutSequence.signOutLocally()
    signIn.reset()
    deletedAccount = nil
    signOutNotice = Self.mayBeDeletedMessage
    await apply(.signedOut)
  }

  /// "Back to sign in" on the deleted screen.
  public func dismissDeletedAccount() {
    deletedAccount = nil
  }

  // MARK: Start over

  /// Start over finished on the server: the ledger is wiped, setup is reset and the first day is
  /// set. What this iPhone kept of the old setup goes, the profile is read again, and setup starts
  /// again, as the web goes to /onboarding after it. The session, this iPhone's device token (the
  /// server keeps devices), the lock and push stay as they are. Offline, the tabs show; Settings
  /// offers setup once the profile loads.
  public func workspaceWasReset() async {
    guard let id = userId, phase == .ready || phase == .onboarding else { return }
    preferences.remove(PreferenceKeys.onboarding(userId: id))
    onboarding = nil
    await loadProfile()
    guard userId == id else { return }
    guard let profile, !profile.isDemo else {
      phase = .ready
      return
    }
    onboarding = OnboardingModel(profile: profile, preferences: preferences, write: writeOnboarding)
    phase = .onboarding
  }

  // MARK: Passkey offer

  private func evaluatePasskeyOffer() {
    guard passkeyOfferPending, phase == .onboarding || phase == .ready else { return }
    passkeyOfferPending = false
    passkeyOffer.evaluate(afterEmailSignIn: true, isDemo: isDemo, canMakePasskeys: canMakePasskeys())
  }

  // MARK: Text capture

  private func startDeviceSetup() {
    guard let userId, let profile, deviceSetupUser != userId else { return }
    deviceSetupUser = userId
    let capture = capture
    let previous = deviceTask
    let isDemo = profile.isDemo
    deviceTask = Task {
      await previous?.value
      await capture.ensureIfWanted(userId: userId, isDemo: isDemo)
    }
  }

  /// Waits for this sign-in's device setup (tests; sign-out waits for it too).
  public func waitForDeviceSetup() async {
    await deviceTask?.value
  }

  // MARK: Sign out

  /// The `SessionGuard` signed this phone out (a refused session): sign-in says why.
  public func sessionEnded() {
    signOutNotice = SessionGuard.endedMessage
    signIn.reset()
  }

  /// "Sign out" after its confirmation. Waits for a device setup in flight first, so the device it
  /// stores is the one revoked.
  public func signOut() async {
    guard !isSigningOut, userId != nil else { return }
    isSigningOut = true
    defer { isSigningOut = false }
    await deviceTask?.value
    let report = await signOutSequence.run()
    signIn.reset()
    signOutNotice = report.notice
    // The session manager publishes .signedOut; apply it now too, so the screen never waits on it.
    await apply(.signedOut)
  }
}

/// What the signed-out screen says after Delete account (the web's /account-deleted pages).
public struct DeletedAccount: Equatable, Sendable {
  /// The sweep after the account failed: a file that was still uploading may be left in storage
  /// (the web's /account-deleted/files-left), so the words never say every file is gone.
  public var filesLeft: Bool

  public init(filesLeft: Bool) {
    self.filesLeft = filesLeft
  }

  // The web's words (apps/web/src/components/legal/account-deleted.tsx, draft copy for the owner).

  public static let title = "Your account is deleted"
  public static let lead = "Nett has deleted your account and everything in it."
  public static let shortcut =
    "Your phone’s Shortcut can’t send to Nett any more: you can delete it, and its automation, from the Shortcuts app."
  public static let traces =
    "The request logs of Nett’s hosting providers can keep traces of your last visits, such as your IP address, for up to a day."
  public static let tracesLink = "What is left, and for how long"
  public static let backToSignIn = "Back to sign in"

  /// What went: never "every file" when one may be left.
  public var whatWent: String {
    filesLeft
      ? "Your ledger, SMS, phones, agent tokens, passkeys and activity log are gone, and you are signed out on every device. Your statement files and receipt photos are deleted too, except any file that was still uploading as your account went, which can stay in storage for now."
      : "Your ledger, SMS, statement files, receipt photos, phones, agent tokens, passkeys and activity log are gone, and you are signed out on every device."
  }
}
