import UIKit

/// Asks iOS for time to finish work that must not be cut off when Nett goes to the background (a
/// deletion whose answer says what happened). iOS gives a limited time; when it runs out the work
/// is left to its own timeout and the claim is handed back, so the app is never ended for holding
/// it.
@MainActor
enum BackgroundTime {
  static func run<T>(named name: String, _ work: () async -> T) async -> T {
    let claim = Claim()
    claim.id = UIApplication.shared.beginBackgroundTask(withName: name) { claim.end() }
    defer { claim.end() }
    return await work()
  }

  /// The background task's identifier, ended once (by the work finishing or by iOS's deadline).
  @MainActor private final class Claim {
    var id = UIBackgroundTaskIdentifier.invalid

    func end() {
      guard id != .invalid else { return }
      UIApplication.shared.endBackgroundTask(id)
      id = .invalid
    }
  }
}
