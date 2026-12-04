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
      }
    }
  }
}

/// What this build can do, decided once at launch.
enum Launch {
  case ready(ShellContext)
  case setupNeeded(SetupProblem)

  @MainActor
  static func resolve(bundle: Bundle = .main) -> Launch {
    do {
      let config = try NettConfig.fromBundle(bundle)
      guard config.isComplete else { return .setupNeeded(.missingPublishableKey) }
      return .ready(.live(config: config))
    } catch {
      return .setupNeeded(SetupProblem(error))
    }
  }
}
