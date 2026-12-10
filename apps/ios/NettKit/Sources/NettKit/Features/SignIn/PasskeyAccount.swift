import Foundation

/// The signed-in passkey calls (list, rename, delete, add) with this phone's access token, over the
/// GoTrue client sign-in uses (`AppServices.goTrue`). A 401 refreshes once and retries.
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

  /// Previews (the screen tour): the list is two synthetic passkeys, so a capture shows the list and
  /// not "No connection" (review of #117, 10 Dec 2026); renaming, removing and adding fail as if
  /// offline.
  public static func sample(sessions: SessionManager) -> PasskeyAccount {
    PasskeyAccount(
      client: GoTrueClient(
        config: NettConfig.preview.goTrue(publishableKey: "preview"),
        transport: RecordingTransport(handler: { request in
          request.httpMethod == "GET" && request.url?.path.hasSuffix("/passkeys") == true
            ? .json(200, PasskeyAccount.samplePasskeys) : .failure(.offline)
        })),
      sessions: sessions)
  }

  /// Two synthetic passkeys, as GoTrue lists them.
  static let samplePasskeys = """
    [{"id":"0b000000-0000-4000-8000-000000000001","friendly_name":"Sample iPhone",\
    "created_at":"2026-11-12T08:30:00Z","last_used_at":"2026-12-03T05:00:00Z"},\
    {"id":"0b000000-0000-4000-8000-000000000002","friendly_name":"Sample Mac",\
    "created_at":"2026-11-20T10:15:00Z","last_used_at":null}]
    """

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
