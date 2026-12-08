import Foundation
import Observation

/// Hands out a valid access token for app API calls (`SessionManager` in the app).
public protocol AccessTokenProviding: Sendable {
  /// A request's owning sign-in. A fixed token provider has no session to bind.
  func requestSession() async throws(AuthError) -> SessionIdentity?
  func validAccessToken() async throws(AuthError) -> String
  /// After an app API 401: refresh once and return the new token.
  func forceRefresh() async throws(AuthError) -> String
}

extension AccessTokenProviding {
  public func requestSession() async throws(AuthError) -> SessionIdentity? { nil }
}

extension SessionManager: AccessTokenProviding {}

/// The app's composition root: one place that builds every service from `NettConfig`. Views and
/// view models receive what they need from here (or from `preview()` in previews and tests).
@MainActor
@Observable
public final class AppServices {
  public let config: NettConfig
  public let api: any NettAPI
  public let sessions: SessionManager
  /// The GoTrue client sign-in uses (signed-in passkey calls use it too).
  public let goTrue: GoTrueClient
  public let signIn: SignInService
  /// The email link on its way; sign-out clears it.
  public let pendingSignIn: PendingPKCEStore
  public let ingest: IngestGate
  public let deviceStore: DeviceTokenStore
  public let registrar: DeviceRegistrar
  /// The App Group container (widget snapshot, pending routes); nil when the group is unavailable.
  public let appGroupURL: URL?

  public init(
    config: NettConfig, api: any NettAPI, sessions: SessionManager, goTrue: GoTrueClient, signIn: SignInService,
    pendingSignIn: PendingPKCEStore, ingest: IngestGate, deviceStore: DeviceTokenStore, registrar: DeviceRegistrar,
    appGroupURL: URL?
  ) {
    self.config = config
    self.api = api
    self.sessions = sessions
    self.goTrue = goTrue
    self.signIn = signIn
    self.pendingSignIn = pendingSignIn
    self.ingest = ingest
    self.deviceStore = deviceStore
    self.registrar = registrar
    self.appGroupURL = appGroupURL
  }

  /// Production wiring: Keychain stores in the shared access group, URLSession transports.
  public static func live(config: NettConfig) -> AppServices {
    let transport = URLSessionTransport()
    let goTrue = GoTrueClient(config: config.goTrue(), transport: transport)
    let sessions = SessionManager(
      refresher: goTrue, store: KeychainSessionStore.system(accessGroup: config.keychainGroup))
    let pending = PendingPKCEStore(keychain: SystemKeychain.session(accessGroup: config.appKeychainGroup))
    // The pending sign-in used to live in the group the share extension shares: it is
    // 15-minute state, so the old item is dropped, not moved. Only with both groups resolved and
    // different: a delete without a group would match the new item too.
    if let own = config.appKeychainGroup, let shared = config.keychainGroup, own != shared {
      try? SystemKeychain.session(accessGroup: shared).remove(KeychainItems.pendingPKCEAccount)
    }
    let api = LiveNettAPI(
      baseURL: config.appAPIURL, transport: transport, tokens: sessions, client: config.client)
    let deviceStore = DeviceTokenStore.system(accessGroup: config.keychainGroup)
    return AppServices(
      config: config,
      api: api,
      sessions: sessions,
      goTrue: goTrue,
      // Explore the demo asks the app API for the demo's one-time token (POST /v1/demo/session).
      signIn: SignInService(client: goTrue, sessions: sessions, pending: pending, demo: api),
      pendingSignIn: pending,
      // Saving a text runs inside an App Intent with a hard deadline: short timeouts.
      ingest: IngestGate(
        client: IngestClient(url: config.ingestURL, transport: URLSessionTransport(timeouts: .short))),
      deviceStore: deviceStore,
      registrar: registrar(store: deviceStore, api: api, sessions: sessions),
      appGroupURL: AppGroup.containerURL(identifier: config.appGroup)
    )
  }

  /// Previews and tests: `MockNettAPI`, in-memory keychains, and transports that never reach the
  /// network (sign-in and ingest calls fail as if offline).
  public static func preview(api: any NettAPI = MockNettAPI.preview()) -> AppServices {
    let config = NettConfig.preview
    let offline = RecordingTransport(handler: { _ in .failure(.offline) })
    let goTrue = GoTrueClient(
      config: config.goTrue(publishableKey: "preview"),
      transport: offline
    )
    let sessions = SessionManager(
      refresher: goTrue, store: KeychainSessionStore(keychain: InMemoryKeychain()))
    let deviceStore = DeviceTokenStore(keychain: InMemoryKeychain())
    let pending = PendingPKCEStore(keychain: InMemoryKeychain())
    return AppServices(
      config: config,
      api: api,
      sessions: sessions,
      goTrue: goTrue,
      signIn: SignInService(client: goTrue, sessions: sessions, pending: pending),
      pendingSignIn: pending,
      ingest: IngestGate(client: IngestClient(url: config.ingestURL, transport: offline)),
      deviceStore: deviceStore,
      registrar: registrar(store: deviceStore, api: api, sessions: sessions),
      appGroupURL: nil
    )
  }

  private static func registrar(store: DeviceTokenStore, api: any NettAPI, sessions: SessionManager) -> DeviceRegistrar {
    DeviceRegistrar(
      store: store, sessions: sessions,
      listDevices: { try await api.devices().map { ServerDevice(id: $0.id, revoked: $0.revokedAt != nil) } },
      createDevice: { name in
        let created = try await api.createDevice(name: name)
        return DeviceRegistrar.Created(id: created.item.id, token: created.token)
      },
      revokeDevice: { id in try await api.revokeDevice(id: id) }
    )
  }
}
