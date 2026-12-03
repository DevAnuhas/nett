import Foundation

/// Where the session lives between launches (the shared Keychain in the app and extensions).
public protocol SessionStore: Sendable {
  func load() throws(KeychainError) -> AuthSession?
  func save(_ session: AuthSession) throws(KeychainError)
  func clear() throws(KeychainError)
}

/// The two GoTrue calls `SessionManager` makes. `GoTrueClient` is the real one.
public protocol SessionRefreshing: Sendable {
  func refresh(_ refreshToken: String) async throws(AuthError) -> AuthSession
  func signOut(accessToken: String) async throws(AuthError)
}

extension GoTrueClient: SessionRefreshing {}

/// Who is signed in, as the UI sees it.
public enum AuthState: Sendable, Equatable {
  case signedOut
  case signedIn(userId: String, email: String?)

  init(_ session: AuthSession?) {
    self = session.map { .signedIn(userId: $0.userId, email: $0.email) } ?? .signedOut
  }
}
