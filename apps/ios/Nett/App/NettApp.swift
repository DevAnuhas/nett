// The app entry point: the configuration decides between the "Setup needed" screen and the shell
// (docs/ios/ARCHITECTURE.md §1, §10).
import NettKit
import SwiftUI

@main
struct NettApp: App {
  @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
  @State private var launch = Launch.resolve()

  var body: some Scene {
    WindowGroup {
      switch launch {
      case .ready(let shell):
        ShellRoot(shell: shell, appDelegate: appDelegate)
      case .setupNeeded(let problem):
        SetupNeededView(problem: problem)
      #if DEBUG
        case .tabPreview(let shell):
          let arguments = ProcessInfo.processInfo.arguments
          let accountEdit = PreviewRoute.accountEdit(arguments: arguments)
          MainTabView().shellEnvironment(shell)
            .environment(\.opensAccountEditForPreview, accountEdit != nil)
            .environment(\.previewRevealAnchor, PreviewRoute.reveal(arguments: arguments)?.anchor)
            .task {
              await shell.signInForPreview()
              // This iPhone registers as a capture device after sign-in; waiting for it makes every
              // capture show the same phones and the same activity (review of #117, 10 Dec 2026).
              await shell.gate.waitForDeviceSetup()
              shell.syncQuestions()
              await shell.questions?.load()
              if let accountEdit, let isSpendable = accountEdit.isSpendable {
                // Saved as the switch saves it, so the Edit form opens on that state.
                _ = try? await shell.services.api.updateAccount(
                  id: accountEdit.accountId, UpdateAccountInput(isSpendable: isSpendable))
              }
              if let route = PreviewRoute.route(arguments: arguments) { shell.router.open(route) }
              // The screen tour (scripts/ci/ios-screens.sh) captures once this file exists: by then the
              // screen is open and its push has settled, so a capture never shows the launch screen.
              try? await Task.sleep(for: PreviewRoute.settleTime(arguments: arguments))
              try? Data().write(to: PreviewRoute.readyMarkerURL)
            }
            .onOpenURL { url in
              if let link = DeepLink(url: url, scheme: shell.services.config.urlScheme) { shell.router.follow(link) }
            }
      #endif
      }
    }
  }
}

/// What this build can do, decided once at launch.
enum Launch {
  case ready(ShellContext)
  case setupNeeded(SetupProblem)
  #if DEBUG
    case tabPreview(ShellContext)
  #endif

  @MainActor
  static func resolve(bundle: Bundle = .main) -> Launch {
    #if DEBUG
      if ProcessInfo.processInfo.arguments.contains("--nett-tab-preview") {
        return .tabPreview(.preview())
      }
    #endif
    do {
      let config = try NettConfig.fromBundle(bundle)
      guard config.isComplete else { return .setupNeeded(.missingPublishableKey) }
      return .ready(.live(config: config))
    } catch {
      return .setupNeeded(SetupProblem(error))
    }
  }
}
