import Observation
import UIKit
import UserNotifications

/// The UIKit side SwiftUI does not cover: the APNs token and notification taps (§8). The shell
/// observes the two values and clears them once used.
@MainActor
@Observable
final class AppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
  /// The device token APNs gave this launch.
  var pushToken: Data?
  /// The in-app path of a tapped notification (`userInfo.url`, e.g. `/questions?q=<id>`).
  var tappedPath: String?

  func application(
    _ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    UNUserNotificationCenter.current().delegate = self
    return true
  }

  func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
    pushToken = deviceToken
  }

  func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: any Error) {
    // Nothing to tell the person: Settings still shows the permission, and the next launch asks
    // APNs again. Never log the error (it can carry the bundle's entitlements).
  }

  /// A tap on a notification: open its in-app path.
  nonisolated func userNotificationCenter(
    _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse
  ) async {
    let path = response.notification.request.content.userInfo["url"] as? String
    await MainActor.run { self.tappedPath = path }
  }

  /// While nett is open, a notification still shows as a banner.
  nonisolated func userNotificationCenter(
    _ center: UNUserNotificationCenter, willPresent notification: UNNotification
  ) async -> UNNotificationPresentationOptions {
    [.banner, .list, .sound]
  }
}
