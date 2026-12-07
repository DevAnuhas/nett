import NettKit
import Observation
import SwiftUI
import UserNotifications

/// The shell's composition: the guarded services, the gate (sign-in → setup → tabs), the launch
/// splash, the lock, the router, the Undo center and the small services Settings needs. Built once
/// per launch (`live`) or for a preview (`preview`). No logic of its own beyond wiring and the badge.
@MainActor
@Observable
final class ShellContext {
  let services: AppServices
  let gate: AppGateModel
  let lock: AppLockModel
  let preferences: Preferences
  let passkeys: PasskeyAccount
  let push: PushRegistrar
  let permissions: any PushPermissionProviding
  let captureSetup: TextCaptureSetup
  let sessionGuard: SessionGuard
  /// The widgets' snapshot of the ledger (sign-out and Start over delete it).
  let snapshots: WidgetSnapshotWriter
  /// The launch splash: links, the lock's prompt and sheets wait until it has gone.
  let splash: SplashModel
  let router = Router()
  let undo = UndoCenter.app()
  /// One per signed-in session, shared by Home's card, the Questions tab and its badge (the today
  /// builder's model); nil while signed out.
  private(set) var questions: QuestionsModel?
  private(set) var recurring: RecurringChargesModel?
  private var questionsUser: String?
  /// A link that arrived while signed out, in setup, locked or during the splash: followed once the
  /// tabs show.
  private(set) var pendingLink: DeepLink?
  /// A statement opened in nett before the tabs could show it.
  private var pendingFile: URL?
  /// The APNs token this launch (registered again for whoever signs in next).
  private var pushToken: Data?

  init(
    services: AppServices, gate: AppGateModel, lock: AppLockModel, preferences: Preferences,
    passkeys: PasskeyAccount, push: PushRegistrar, permissions: any PushPermissionProviding,
    captureSetup: TextCaptureSetup, sessionGuard: SessionGuard, snapshots: WidgetSnapshotWriter, splash: SplashModel
  ) {
    self.services = services
    self.gate = gate
    self.lock = lock
    self.preferences = preferences
    self.passkeys = passkeys
    self.push = push
    self.permissions = permissions
    self.captureSetup = captureSetup
    self.sessionGuard = sessionGuard
    self.snapshots = snapshots
    self.splash = splash
    sessionGuard.onEnded = { [weak gate, router] in
      if gate?.sessionEnded() == true { router.reset() }
    }
  }

  /// Production wiring over `AppServices.live`.
  static func live(config: NettConfig) -> ShellContext {
    let base = AppServices.live(config: config)
    let snapshots = WidgetSnapshotWriter.app(base)
    let sessionGuard = SessionGuard(sessions: base.sessions, snapshots: snapshots)
    let services = base.guarded(by: sessionGuard)
    let preferences = Preferences(store: UserDefaultsPreferenceStore())
    let passkeys = PasskeyAccount(client: services.goTrue, sessions: services.sessions)
    let lock = AppLockModel(preferences: preferences, authenticator: LocalDeviceOwnerAuthenticator())
    // Sign-out talks to the unguarded API: its own 401s must not look like a session that ended.
    let signOut = SignOutSequence(
      api: base.api, sessions: services.sessions, deviceStore: services.deviceStore,
      pendingSignIn: services.pendingSignIn, preferences: preferences, snapshots: snapshots)
    return assemble(
      services: services, preferences: preferences, passkeys: passkeys, lock: lock, signOut: signOut,
      permissions: SystemPushPermissions(), sessionGuard: sessionGuard, snapshots: snapshots,
      deviceName: DeviceModelName.current, splash: SplashModel(reduceMotion: UIAccessibility.isReduceMotionEnabled))
  }

  /// Previews: the mock API, in-memory stores, a lock that always opens, nothing on the network, the
  /// splash already gone.
  static func preview(api: MockNettAPI = .preview(), lockEnabled: Bool = false) -> ShellContext {
    let services = AppServices.preview(api: api)
    let preferences = Preferences.inMemory()
    // Previews open as the sample owner with a stored choice: the screen, not the lock or setup's
    // lock question (unless `lockEnabled`).
    preferences.set(AppLockMigration(unclaimed: nil), for: PreferenceKeys.appLockMigration)
    preferences.set(SampleData.Ids.user, for: PreferenceKeys.appLockUser)
    preferences.set(AppLockSettings(isEnabled: lockEnabled), for: PreferenceKeys.appLock(userId: SampleData.Ids.user))
    let noWidgets = WidgetSnapshotWriter(directory: nil, reload: {})
    let sessionGuard = SessionGuard(sessions: services.sessions, snapshots: noWidgets)
    let splash = SplashModel(reduceMotion: false)
    splash.skip()
    return assemble(
      services: services, preferences: preferences, passkeys: .offline(sessions: services.sessions),
      lock: AppLockModel(preferences: preferences, authenticator: PreviewAuthenticator()),
      signOut: SignOutSequence(
        api: api, sessions: services.sessions, deviceStore: services.deviceStore,
        pendingSignIn: services.pendingSignIn, preferences: preferences, snapshots: noWidgets),
      permissions: PreviewPermissions(), sessionGuard: sessionGuard, snapshots: noWidgets,
      deviceName: "iPhone 14 Pro",
      splash: splash)
  }

  private static func assemble(
    services: AppServices, preferences: Preferences, passkeys: PasskeyAccount, lock: AppLockModel,
    signOut: SignOutSequence, permissions: any PushPermissionProviding, sessionGuard: SessionGuard,
    snapshots: WidgetSnapshotWriter, deviceName: String, splash: SplashModel
  ) -> ShellContext {
    let capture = TextCaptureSetup(registrar: services.registrar, preferences: preferences, deviceName: deviceName)
    let api = services.api
    let gate = AppGateModel(
      sessions: services.sessions, fetchProfile: { try await api.me() }, updateProfile: { try await api.updateMe($0) },
      signIn: SignInModel(service: services.signIn),
      passkeyOffer: PasskeyOfferModel(account: passkeys, preferences: preferences),
      capture: capture, preferences: preferences, signOut: signOut,
      canMakePasskeys: { lock.method != .unavailable }, isLocked: { lock.isLocked }, lock: lock)
    #if DEBUG
      let environment = PushEnvironment.development
    #else
      let environment = PushEnvironment.production
    #endif
    return ShellContext(
      services: services, gate: gate, lock: lock, preferences: preferences, passkeys: passkeys,
      push: PushRegistrar(api: api, preferences: preferences, environment: environment, sessions: services.sessions),
      permissions: permissions,
      captureSetup: capture, sessionGuard: sessionGuard, snapshots: snapshots, splash: splash)
  }

  /// Previews: signed in as the mock's owner (the gate loads the mock profile).
  func signInForPreview() async {
    guard let profile = try? await services.api.me() else { return }
    let session = AuthSession(
      accessToken: "preview-access", refreshToken: "preview-refresh",
      expiresAt: Int(Date().timeIntervalSince1970) + 3_600, userId: profile.userId, email: profile.email)
    try? await services.sessions.signIn(session)
    await gate.apply(await services.sessions.state)
  }

  // MARK: Questions

  /// Makes the session's QuestionsModel when someone signs in, drops it when they sign out.
  func syncQuestions() {
    let user = gate.phase == .signedOut || gate.phase == .starting ? nil : gate.userId
    guard user != questionsUser else { return }
    questionsUser = user
    questions = user == nil ? nil : QuestionsModel(api: services.api)
    recurring = user.map { RecurringChargesModel(api: services.api, sessions: services.sessions, userId: $0) }
  }

  /// Start over finished on the server. Everything this iPhone shows of the old ledger goes: the
  /// open sheets and stacks, Undo offers for writes that no longer exist, the shared Questions
  /// model (and its badge) and the widgets' snapshot. Then the gate reads the profile again and
  /// setup starts, as the web goes to /onboarding. The session, this iPhone's device token (the
  /// server keeps phones), the lock and push stay as they are.
  func startedOver() async {
    router.reset()
    undo.dismissAll()
    try? snapshots.delete()
    questions = nil
    recurring = nil
    questionsUser = nil
    await gate.workspaceWasReset()
    syncQuestions()
  }

  /// Re-reads the open questions (foreground, after a sheet closed): the badge follows.
  func refreshQuestions() async {
    guard gate.phase == .ready, let questions else { return }
    await questions.load()
  }

  /// Groups + singles, as the web's nav badge counts them.
  var questionsBadge: Int { questions?.badgeCount ?? 0 }

  // MARK: Push

  /// Asks iOS for the APNs token when notifications are already allowed (never asks permission).
  func registerForPushIfAllowed() async {
    guard gate.phase == .ready || gate.phase == .onboarding else { return }
    if await permissions.current() == .allowed { UIApplication.shared.registerForRemoteNotifications() }
  }

  /// The APNs token arrived (AppDelegate): kept for this launch, and sent when someone is signed in.
  func received(pushToken token: Data) async {
    pushToken = token
    await registerPushToken()
  }

  /// Retries a push-token removal an earlier sign-out could not finish (at launch, signed in).
  func removePendingPushToken() async {
    guard gate.phase == .ready || gate.phase == .onboarding, let session = await gate.activeSession()
    else { return }
    _ = await SessionIdentity.$required.withValue(session) {
      await push.removePending()
    }
  }

  /// Sign-out: the APNs token stops working (a push to it answers 410 and the server drops it), so
  /// the last person's alerts cannot reach this iPhone even when the server missed the removal.
  func stopRemoteNotifications() {
    UIApplication.shared.unregisterForRemoteNotifications()
  }

  /// Sends this launch's token for the person signed in now (also after a later sign-in: iOS hands
  /// out the same token, so the AppDelegate's value does not change).
  func registerPushToken() async {
    guard let pushToken, gate.phase == .ready || gate.phase == .onboarding,
      let session = await gate.activeSession()
    else { return }
    let stored = try? services.deviceStore.load()
    let deviceId = stored?.userId == session.userId ? stored?.deviceId : nil
    _ = await SessionIdentity.$required.withValue(session) {
      await push.register(deviceToken: pushToken, deviceId: deviceId)
    }
  }

  // MARK: Links

  /// The tabs are showing, unlocked, with the splash gone: a link or a sheet can open now.
  private var canOpenNow: Bool {
    LinkGate.canOpen(phase: gate.phase, isLocked: lock.isLocked, isSplashShowing: splash.isShowing)
  }

  /// Follows a link now when the tabs can show it, else keeps it for then.
  func follow(_ link: DeepLink) {
    if canOpenNow {
      router.follow(link)
    } else {
      pendingLink = link
    }
  }

  func followPendingLink() {
    guard canOpenNow else { return }
    if let link = pendingLink {
      pendingLink = nil
      router.follow(link)
    }
    if let url = pendingFile {
      pendingFile = nil
      router.open(.importFileAt(url))
    }
  }

  /// A link or a file is waiting to open (it wins over the AI notice).
  var hasPendingLink: Bool { pendingLink != nil || pendingFile != nil }

  /// Sign-out: links and files meant for the last person are dropped.
  func forgetPending() {
    pendingLink = nil
    pendingFile = nil
  }

  /// A statement opened in nett from Files or Mail: the import sheet on that file (it reads the
  /// file, removes the Inbox copy, and uploads nothing until its button is tapped).
  func openFile(_ url: URL) {
    if canOpenNow {
      router.open(.importFileAt(url))
    } else {
      pendingFile = url
    }
  }
}

/// `UNUserNotificationCenter`, reduced to what Settings needs.
struct SystemPushPermissions: PushPermissionProviding {
  func current() async -> PushPermission {
    let status = await UNUserNotificationCenter.current().notificationSettings().authorizationStatus
    switch status {
    case .notDetermined: return .notDetermined
    case .denied: return .denied
    case .authorized, .provisional, .ephemeral: return .allowed
    @unknown default: return .denied
    }
  }

  func request() async -> PushPermission {
    _ = try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge])
    return await current()
  }
}

/// Previews: the lock always opens.
struct PreviewAuthenticator: DeviceOwnerAuthenticating {
  func method() -> DeviceOwnerMethod { .faceID }
  func authenticate(reason: String) async -> DeviceOwnerOutcome { .success }
}

/// Previews: notifications not asked yet; asking allows.
struct PreviewPermissions: PushPermissionProviding {
  func current() async -> PushPermission { .notDetermined }
  func request() async -> PushPermission { .allowed }
}

extension View {
  /// Everything a screen may read from the environment: the services, the router, the Undo
  /// center, the shell.
  func shellEnvironment(_ shell: ShellContext) -> some View {
    environment(shell.services)
      .environment(shell.router)
      .environment(shell.undo)
      .environment(shell)
      .environment(\.recurringCharges, shell.recurring)
  }
}
