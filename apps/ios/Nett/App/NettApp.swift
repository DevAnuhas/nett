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
          MainTabView().shellEnvironment(shell)
            .task {
              await shell.signInForPreview()
              shell.syncQuestions()
              await shell.questions?.load()
              if let route = PreviewRoute.route(arguments: ProcessInfo.processInfo.arguments) { shell.router.open(route) }
              // The screen tour (scripts/ci/ios-screens.sh) captures once this file exists: by then the
              // screen is open and its push has settled, so a capture never shows the launch screen.
              try? await Task.sleep(for: .seconds(1))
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
