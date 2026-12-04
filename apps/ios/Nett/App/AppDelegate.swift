import NettKit
import Observation
import UIKit
import UserNotifications

/// The UIKit side SwiftUI does not cover: the APNs token, notification taps (§8) and Home Screen
/// quick actions. The shell observes the three values and clears them once used.
@MainActor
@Observable
final class AppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
  /// The device token APNs gave this launch.
  var pushToken: Data?
  /// The in-app path of a tapped notification (`userInfo.url`, e.g. `/questions?q=<id>`).
  var tappedPath: String?
  /// A Home Screen quick action chosen at launch or while nett was in the background.
  var quickAction: QuickAction?

  /// The instance SwiftUI made (`@UIApplicationDelegateAdaptor`), for the scene delegate, which
  /// UIKit makes on its own. (`UIApplication.shared.delegate` is SwiftUI's, not this one.)
  private(set) static weak var current: AppDelegate?

  func application(
    _ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    Self.current = self
    UNUserNotificationCenter.current().delegate = self
    return true
  }

  /// Every scene gets `QuickActionSceneDelegate`: SwiftUI still builds the window and handles
  /// URLs, user activities and the scene phase; this one only adds the quick actions.
  func application(
    _ application: UIApplication, configurationForConnecting connectingSceneSession: UISceneSession,
    options: UIScene.ConnectionOptions
  ) -> UISceneConfiguration {
    let configuration = UISceneConfiguration(name: nil, sessionRole: connectingSceneSession.role)
    configuration.delegateClass = QuickActionSceneDelegate.self
    return configuration
  }

  /// A quick action's item, from either path below. Returns whether it was one of nett's.
  @discardableResult
  func received(_ item: UIApplicationShortcutItem) -> Bool {
    guard let action = QuickAction(type: item.type, bundleIdentifier: Bundle.main.bundleIdentifier ?? "") else {
      return false
    }
    quickAction = action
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

/// Home Screen quick actions reach a scene delegate, never SwiftUI: a cold launch brings the item in
/// the connection options, a launch from the background through `performActionFor`.
@MainActor
final class QuickActionSceneDelegate: NSObject, UIWindowSceneDelegate {
  func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
    if let item = connectionOptions.shortcutItem { AppDelegate.current?.received(item) }
  }

  func windowScene(_ windowScene: UIWindowScene, performActionFor shortcutItem: UIApplicationShortcutItem) async -> Bool {
    AppDelegate.current?.received(shortcutItem) ?? false
  }
}
