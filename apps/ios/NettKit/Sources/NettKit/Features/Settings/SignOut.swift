import Foundation

/// The sign-in and pending link present when deletion was confirmed.
public struct AccountDeletionContext: Sendable {
  public let session: SessionIdentity
  let pending: PendingPKCE?
}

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
/// 1. clear the pending email link captured at confirmation if it is still the same link;
/// 2. remove the local device token and widget snapshot before waiting for remote revocation;
/// 3. revoke the device and remove the push token using the initiating session;
/// 4. forget that session;
/// 5. revoke the old refresh token (`/logout?scope=local`) after local sign-out.
///
/// Server failures still allow local sign-out. Device cleanup applies to the initiating sign-in.
public struct SignOutSequence: Sendable {
  struct Prepared: Sendable {
    let session: SessionIdentity
    let pending: PendingPKCE?
    let device: StoredDevice?
    let pushToken: String?
  }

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

  func pendingEmail() async -> PendingPKCE? {
    await pendingSignIn.active()
  }

  func prepare(userId: String, pending: PendingPKCE?) async -> Prepared? {
    await sessions.beginSignOut(userId: userId) { session in
      let stored = try? deviceStore.load()
      let device = stored?.userId == session.userId ? stored : nil
      try? deviceStore.clear()
      try? snapshots.delete()
      return Prepared(
        session: session, pending: pending, device: device,
        pushToken: PushRegistrar.takeTokenForRemoval(preferences: preferences))
    }
  }

  func run(
    _ plan: Prepared, setup: Task<Void, Never>?, capture: TextCaptureSetup
  ) async -> (report: SignOutReport, revoke: @Sendable () async -> Void)? {
    let session = plan.session
    if let pending = plan.pending { await pendingSignIn.clear(ifMatching: pending) }
    await setup?.value
    let report = await SessionIdentity.$required.withValue(session) {
      var deviceRevoked = true
      if let device = plan.device {
        do {
          try await api.revokeDevice(id: device.deviceId)
        } catch APIError.notFound {
          // Already gone on the server.
        } catch {
          deviceRevoked = false
        }
      }
      let pushRemoved = await PushRegistrar.remove(plan.pushToken, api: api)
      return SignOutReport(deviceRevoked: deviceRevoked, pushRemoved: pushRemoved)
    }
    await capture.waitForRegistration(for: session)
    guard let revoke = await sessions.finishSignOut(for: session, clear: {
      if report.pushRemoved, preferences.value(PreferenceKeys.pendingPushRemoval) == plan.pushToken {
        preferences.remove(PreferenceKeys.pendingPushRemoval)
      }
    }) else { return nil }
    return (report, revoke)
  }

  func deletionContext(session: SessionIdentity) async -> AccountDeletionContext {
    AccountDeletionContext(session: session, pending: await pendingEmail())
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
  func finishAccountRemoval(_ context: AccountDeletionContext, confirmed: Bool) async -> Bool {
    let ended = await sessions.finishAccountRemoval(for: context.session, confirmed: confirmed) {
      try? deviceStore.clear()
      preferences.remove(PreferenceKeys.registeredPushToken)
      try? snapshots.delete()
    }
    guard let ended else { return false }
    if let pending = context.pending { await pendingSignIn.clear(ifMatching: pending) }
    return await sessions.hasEnded(ended)
  }
}
