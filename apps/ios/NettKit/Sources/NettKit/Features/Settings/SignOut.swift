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
      : "Signed out. Nett could not be reached to disconnect this iPhone: remove it under Devices in Settings on the web."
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
/// 5. forget an email link still on its way (its Keychain item), so it cannot sign anyone in later;
/// 6. delete the widget snapshot (`WidgetSnapshotWriter.delete`, which reloads the widgets).
///
/// Every step runs even when an earlier one failed; nothing here can leave the phone signed in.
public struct SignOutSequence: Sendable {
  private let api: any NettAPI
  private let sessions: SessionManager
  private let deviceStore: DeviceTokenStore
  private let pendingSignIn: PendingPKCEStore
  private let preferences: Preferences
  private let snapshots: WidgetSnapshotWriter

  /// `snapshots` is the app's writer (`WidgetSnapshotWriter.app(services)`: the App Group and a
  /// WidgetKit reload).
  public init(
    api: any NettAPI, sessions: SessionManager, deviceStore: DeviceTokenStore, pendingSignIn: PendingPKCEStore,
    preferences: Preferences, snapshots: WidgetSnapshotWriter
  ) {
    self.api = api
    self.sessions = sessions
    self.deviceStore = deviceStore
    self.pendingSignIn = pendingSignIn
    self.preferences = preferences
    self.snapshots = snapshots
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
    await pendingSignIn.clear()
    try? snapshots.delete()
    return SignOutReport(deviceRevoked: deviceRevoked, pushRemoved: pushRemoved)
  }

  /// What sign-out clears on this iPhone, with nothing sent anywhere: for Delete account, whose
  /// first step already revoked this phone's device and removed its push token, and which ends
  /// every session with the account, so a call would only be refused. So:
  ///
  /// 1. forget the session (the Keychain item), without GoTrue;
  /// 2. delete the device Keychain item, so the Save to Nett intent never sends with it again;
  /// 3. forget the registered push token (gone on the server, so no removal is left to retry; a
  ///    removal another account's sign-out left pending stays);
  /// 4. forget an email link still on its way, and delete the widget snapshot.
  public func signOutLocally() async {
    await sessions.signOutLocally()
    try? deviceStore.clear()
    preferences.remove(PreferenceKeys.registeredPushToken)
    await pendingSignIn.clear()
    try? snapshots.delete()
  }

  /// After Delete account answered `deleted`: `signOutLocally`, and the account's own choices here
  /// (lock, setup, text capture) go too: no one will ever sign in as it again.
  public func afterAccountDeleted(userId: String) async {
    await signOutLocally()
    PreferenceKeys.removeAll(of: userId, from: preferences)
  }
}
