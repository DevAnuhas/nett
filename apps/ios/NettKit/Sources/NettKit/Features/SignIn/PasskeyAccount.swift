import Foundation

/// The signed-in passkey calls (list, rename, delete, add) with this phone's access token.
/// `GoTrueClient` is stateless, so the shell builds its own from `NettConfig` (AppServices does not
/// expose the one it made: noted in the shell report). A 401 refreshes once and retries.
public struct PasskeyAccount: Sendable {
  /// The system's add-a-passkey sheet (the app's `AuthorizationController`); tests pass a fake.
  public typealias PresentRegistration =
    @MainActor (PasskeyCreationOptions) async throws(AuthError) -> PasskeyRegistration
  /// The system's sign-in sheet or AutoFill suggestion.
  public typealias PresentAssertion =
    @MainActor (PasskeyRequestOptions) async throws(AuthError) -> PasskeyAssertion

  private let client: GoTrueClient
  private let sessions: SessionManager

  public init(client: GoTrueClient, sessions: SessionManager) {
    self.client = client
    self.sessions = sessions
  }

  /// Production: the configured project over URLSession.
  public static func live(config: NettConfig, sessions: SessionManager) -> PasskeyAccount {
    PasskeyAccount(
      client: GoTrueClient(
        config: GoTrueConfig(supabaseURL: config.supabaseURL, publishableKey: config.publishableKey),
        transport: URLSessionTransport()),
      sessions: sessions)
  }

  /// Previews: every call fails as if offline.
  public static func offline(sessions: SessionManager) -> PasskeyAccount {
    PasskeyAccount(
      client: GoTrueClient(
        config: GoTrueConfig(supabaseURL: NettConfig.preview.supabaseURL, publishableKey: "preview"),
        transport: RecordingTransport(handler: { _ in .failure(.offline) })),
      sessions: sessions)
  }

  public func list() async throws(AuthError) -> [PasskeyInfo] {
    try await withToken { token throws(AuthError) in try await client.listPasskeys(accessToken: token) }
  }

  public func rename(id: String, to name: String) async throws(AuthError) -> PasskeyInfo {
    try await withToken { token throws(AuthError) in
      try await client.renamePasskey(id: id, friendlyName: name, accessToken: token)
    }
  }

  public func delete(id: String) async throws(AuthError) {
    try await withToken { token throws(AuthError) in try await client.deletePasskey(id: id, accessToken: token) }
  }

  /// Step 1 of adding a passkey: the options for the system sheet.
  public func registrationOptions() async throws(AuthError) -> PasskeyChallenge<PasskeyCreationOptions> {
    try await withToken { token throws(AuthError) in try await client.registrationOptions(accessToken: token) }
  }

  /// Step 3: the sheet's new credential, verified and kept by GoTrue.
  public func finishRegistration(challengeId: String, credential: PasskeyRegistration) async throws(AuthError)
    -> PasskeyInfo
  {
    try await withToken { token throws(AuthError) in
      try await client.verifyRegistration(challengeId: challengeId, credential: credential, accessToken: token)
    }
  }

  /// Adds a passkey end to end: options, the sheet (`present`, the app's AuthorizationController),
  /// verify. Cancelling the sheet throws `.passkeyCancelled` (callers stay quiet).
  public func add(present: PresentRegistration) async throws(AuthError) -> PasskeyInfo {
    let challenge = try await registrationOptions()
    let credential = try await present(challenge.options)
    return try await finishRegistration(challengeId: challenge.challengeId, credential: credential)
  }

  private func withToken<T>(_ call: (String) async throws(AuthError) -> T) async throws(AuthError) -> T {
    let token = try await sessions.validAccessToken()
    do {
      return try await call(token)
    } catch .unauthorized {
      return try await call(try await sessions.forceRefresh())
    }
  }
}
