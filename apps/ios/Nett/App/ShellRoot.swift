import NettKit
import SwiftUI

/// The root once the build is configured: sign-in, setup or the tabs (from the gate), the launch
/// splash, the lock and its privacy cover, links of every kind, the passkey offer, and push.
///
/// Order at a cold launch: the splash first, then the lock. The splash covers everything (the app
/// and the lock's cover alike) for at most 2 s and shows nothing of the person's data; Face ID is
/// asked only once it has gone, so the system prompt never lands on the animation, and the splash
/// fades into the lock screen, never into the app. Links and sheets wait for it too. The splash is
/// dropped the moment the scene goes to the background, so the app switcher shows the privacy
/// cover, never the splash, and a return never replays it.
struct ShellRoot: View {
  let shell: ShellContext
  let appDelegate: AppDelegate
  @Environment(\.scenePhase) private var scenePhase

  var body: some View {
    content
      .shellEnvironment(shell)
      .privacyCover(shell.lock)
      .overlay {
        if shell.splash.isShowing { LaunchSplash(model: shell.splash) }
      }
      .nettSheet(isPresented: passkeyOfferShown) {
        PasskeyOfferSheet(model: shell.gate.passkeyOffer)
          .shellEnvironment(shell)
          .privacyCover(shell.lock)
      }
      .task { await shell.gate.run() }
      .task {
        takePendingRoute()
        takeQuickAction()
        if shell.gate.phase.isSettled { shell.splash.appIsReady() }
        if shell.lock.isLocked, scenePhase == .active, !shell.splash.isShowing { await shell.lock.unlock() }
      }
      .onOpenURL { url in
        Task { await open(url) }
      }
      .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
        guard let url = activity.webpageURL else { return }
        Task { await open(url) }
      }
      .onChange(of: scenePhase) { _, phase in sceneChanged(phase) }
      .onChange(of: shell.gate.phase) { old, phase in phaseChanged(phase, from: old) }
      .onChange(of: shell.splash.isShowing) { _, showing in
        if !showing { splashEnded() }
      }
      .onChange(of: shell.lock.isResolved) { _, resolved in
        // The gate has said who is signed in: a lock that is on asks now (never before).
        if resolved, shell.lock.isLocked, scenePhase == .active, !shell.splash.isShowing {
          Task { await shell.lock.unlock() }
        }
      }
      .onChange(of: shell.lock.isLocked) { _, locked in
        guard !locked else { return }
        shell.followPendingLink()
        Task { await shell.gate.completeKeptSignInLink() }
      }
      .onChange(of: appDelegate.pushToken) { _, token in
        guard let token else { return }
        Task { await shell.received(pushToken: token) }
      }
      .onChange(of: appDelegate.quickAction) { _, _ in takeQuickAction() }
      .onChange(of: appDelegate.tappedPath) { _, path in
        guard let path else { return }
        appDelegate.tappedPath = nil
        if let link = DeepLink(inAppPath: path) { shell.follow(link) }
      }
  }

  @ViewBuilder private var content: some View {
    switch shell.gate.phase {
    case .starting, .loading:
      LaunchView()
    case .signedOut:
      // Right after Delete account: say so, then sign-in once the person is done reading.
      if let deleted = shell.gate.deletedAccount {
        AccountDeletedScreen(deleted: deleted)
      } else {
        SignInScreen()
      }
    case .onboarding:
      // Someone new to the lock here is asked about it first (owner, 4 Dec 2026), then setup.
      if shell.gate.isOfferingLock {
        AppLockOfferScreen()
      } else if let model = shell.gate.onboarding {
        // Setup shows the AI disclosure once too, after the lock question (proposed placement).
        OnboardingScreen(model: model)
          .aiNotice()
      } else {
        LaunchView()
      }
    case .ready:
      // The tabs never show without the session's shared QuestionsModel (Home, Questions, badge).
      if shell.questions != nil {
        MainTabView()
          .aiNotice()
      } else {
        LaunchView().onAppear { shell.syncQuestions() }
      }
    }
  }

  /// The offer carries its own privacy cover, so the lock never has to hide it. It waits for the
  /// splash. Only a swipe writes false here, and a swipe is "Not now".
  private var passkeyOfferShown: Binding<Bool> {
    Binding(
      get: { shell.gate.passkeyOffer.isPresented && !shell.splash.isShowing },
      set: { shown in if !shown { shell.gate.passkeyOffer.close() } })
  }

  /// A sign-in link, a deep link, or a statement opened in nett.
  private func open(_ url: URL) async {
    if url.isFileURL {
      shell.openFile(url)
      return
    }
    if await shell.gate.handle(url: url) { return }
    if let link = DeepLink(url: url, scheme: shell.services.config.urlScheme) { shell.follow(link) }
  }

  /// A widget's or the share extension's request, left in the App Group.
  private func takePendingRoute() {
    guard let directory = shell.services.appGroupURL,
      let pending = PendingRoute.take(directory: directory),
      let link = DeepLink(pendingRoute: pending.route)
    else { return }
    shell.follow(link)
  }

  /// A Home Screen quick action: a link like any other (kept while signed out, in setup, locked or
  /// under the splash). Taken only once the scene is active, so a return that must lock has locked
  /// first.
  private func takeQuickAction() {
    guard scenePhase == .active, let action = appDelegate.quickAction else { return }
    appDelegate.quickAction = nil
    shell.follow(action.link)
  }

  private func sceneChanged(_ phase: ScenePhase) {
    switch phase {
    case .background:
      shell.splash.skip()
      shell.lock.didEnterBackground()
    case .active:
      if shell.lock.didBecomeActive(), !shell.splash.isShowing { Task { await shell.lock.unlock() } }
      takePendingRoute()
      takeQuickAction()
      Task { await shell.refreshQuestions() }
    default:
      break
    }
  }

  /// The splash has gone: now the lock asks (when on), and a link kept meanwhile opens.
  private func splashEnded() {
    if shell.lock.isLocked, scenePhase == .active { Task { await shell.lock.unlock() } }
    shell.followPendingLink()
  }

  private func phaseChanged(_ phase: AppGateModel.Phase, from old: AppGateModel.Phase) {
    if phase.isSettled { shell.splash.appIsReady() }
    shell.syncQuestions()
    switch phase {
    case .ready:
      shell.followPendingLink()
      // Home and Questions load the shared queue themselves when they appear.
      Task {
        await shell.removePendingPushToken()
        await shell.registerForPushIfAllowed()
        await shell.registerPushToken()
      }
    case .signedOut:
      if old != .starting { shell.stopRemoteNotifications() }
      shell.router.reset()
      shell.undo.dismissAll()
      shell.forgetPending()
    case .starting, .loading, .onboarding:
      break
    }
  }
}

/// The moment between launch and knowing who is signed in (under the splash; seen only after a slow
/// restore outlasts it).
struct LaunchView: View {
  var body: some View {
    ProgressView()
      .controlSize(.large)
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      .background(Color.palette.page)
      .accessibilityLabel("Opening Nett")
  }
}

#Preview("Signed out") {
  ShellRoot(shell: .preview(), appDelegate: AppDelegate())
}
#Preview("Locked, dark") {
  ShellRoot(shell: .preview(lockEnabled: true), appDelegate: AppDelegate()).preferredColorScheme(.dark)
}
#Preview("Large text") {
  ShellRoot(shell: .preview(), appDelegate: AppDelegate()).dynamicTypeSize(.accessibility3)
}
