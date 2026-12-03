import Foundation

/// What sign-out managed: local sign-out always happens; the server steps are best effort.
public struct SignOutReport: Equatable, Sendable {
  /// This phone's ingest device was revoked on the server (true when there was none).
  public var deviceRevoked: Bool
  /// The push token was removed on the server (true when there was none).
  public var pushRemoved: Bool

  public init(deviceRevoked: Bool, pushRemoved: Bool) {
    self.deviceRevoked = deviceRevoked
    self.pushRemoved = pushRemoved
  }

  /// One line for the sign-in screen when the server could not be told, else nil.
  public var notice: String? {
    deviceRevoked
      ? nil
      : "Signed out. nett could not be reached to disconnect this iPhone: remove it under Devices in Settings on the web."
  }
}

/// Sign out (docs/ios/ARCHITECTURE.md §3.3), in an order that works:
///
/// 1. revoke this phone's device token (`DELETE /v1/devices/:id`), so texts stop flowing; it needs
///    the session, so it runs first;
/// 2. remove the push token (`DELETE /v1/push-tokens/:token`), same reason;
/// 3. forget the session and revoke the refresh token (`/logout?scope=local`): `SessionManager`
///    clears its Keychain item before it calls the network;
/// 4. delete the device Keychain item (whether or not step 1 reached the server: the Save to nett
///    intent must never send with it again);
/// 5. delete the App Group snapshot (and any pending route), then reload the widgets.
///
/// Every step runs even when an earlier one failed; nothing here can leave the phone signed in.
public struct SignOutSequence: Sendable {
  private let api: any NettAPI
  private let sessions: SessionManager
  private let deviceStore: DeviceTokenStore
  private let preferences: Preferences
  private let appGroupURL: URL?
  private let reloadWidgets: @Sendable () async -> Void

  public init(
    api: any NettAPI, sessions: SessionManager, deviceStore: DeviceTokenStore, preferences: Preferences,
    appGroupURL: URL?, reloadWidgets: @escaping @Sendable () async -> Void
  ) {
    self.api = api
    self.sessions = sessions
    self.deviceStore = deviceStore
    self.preferences = preferences
    self.appGroupURL = appGroupURL
    self.reloadWidgets = reloadWidgets
  }

  public func run() async -> SignOutReport {
    let device = try? deviceStore.load()
    var deviceRevoked = true
    if let device {
      do {
        try await api.revokeDevice(id: device.deviceId)
      } catch APIError.notFound {
        // Already gone on the server: as good as revoked.
      } catch {
        deviceRevoked = false
      }
    }
    let pushRemoved = await PushRegistrar.unregister(api: api, preferences: preferences)
    await sessions.signOut()
    try? deviceStore.clear()
    if let appGroupURL {
      try? SharedFileStore<JSONValue>(directory: appGroupURL, fileName: SharedFileName.snapshot).delete()
      try? DeepLink.Pending.store(in: appGroupURL).delete()
    }
    await reloadWidgets()
    return SignOutReport(deviceRevoked: deviceRevoked, pushRemoved: pushRemoved)
  }
}
