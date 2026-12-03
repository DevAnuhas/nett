import NettKit
import SwiftUI

/// The root once the build is configured: sign-in, setup or the tabs (from the gate), the lock and
/// its privacy cover, links of every kind, the passkey offer, and push.
struct ShellRoot: View {
  let shell: ShellContext
  let appDelegate: AppDelegate
  @Environment(\.scenePhase) private var scenePhase

  var body: some View {
    content
      .shellEnvironment(shell)
      .privacyCover(shell.lock)
      .sheet(isPresented: passkeyOfferShown) {
        PasskeyOfferSheet(model: shell.gate.passkeyOffer)
          .shellEnvironment(shell)
          .privacyCover(shell.lock)
      }
      .task { await shell.gate.run() }
      .task {
        takePendingRoute()
        if shell.lock.isLocked, scenePhase == .active { await shell.lock.unlock() }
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
      .onChange(of: shell.lock.isLocked) { _, locked in
        guard !locked else { return }
        shell.followPendingLink()
        Task { await shell.gate.completeKeptSignInLink() }
      }
      .onChange(of: appDelegate.pushToken) { _, token in
        guard let token else { return }
        Task { await shell.received(pushToken: token) }
      }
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
      SignInScreen()
    case .onboarding:
      if let model = shell.gate.onboarding {
        OnboardingScreen(model: model)
      } else {
        LaunchView()
      }
    case .ready:
      // The tabs never show without the session's shared QuestionsModel (Home, Questions, badge).
      if shell.questions != nil {
        MainTabView()
      } else {
        LaunchView().onAppear { shell.syncQuestions() }
      }
    }
  }

  /// The offer carries its own privacy cover, so the lock never has to hide it. Only a swipe
  /// writes false here, and a swipe is "Not now".
  private var passkeyOfferShown: Binding<Bool> {
    Binding(
      get: { shell.gate.passkeyOffer.isPresented },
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

  private func sceneChanged(_ phase: ScenePhase) {
    switch phase {
    case .background:
      shell.lock.didEnterBackground()
    case .active:
      if shell.lock.didBecomeActive() { Task { await shell.lock.unlock() } }
      takePendingRoute()
      Task { await shell.refreshQuestions() }
    default:
      break
    }
  }

  private func phaseChanged(_ phase: AppGateModel.Phase, from old: AppGateModel.Phase) {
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

/// The moment between launch and knowing who is signed in.
struct LaunchView: View {
  var body: some View {
    ProgressView()
      .controlSize(.large)
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      .background(Color.palette.page)
      .accessibilityLabel("Opening nett")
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
