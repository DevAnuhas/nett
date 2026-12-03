import AuthenticationServices
import NettKit
import SwiftUI

/// The system passkey sheets through SwiftUI's `AuthorizationController` (no delegate or anchor
/// plumbing), in the shapes NettKit's models take: requests built by `PasskeyAuthorization`, results
/// turned into GoTrue's WebAuthn JSON, every failure an `AuthError` (cancel stays quiet).
@MainActor
struct PasskeySheets {
  let controller: AuthorizationController

  /// "Sign in with a passkey".
  func assert(_ options: PasskeyRequestOptions) async throws(AuthError) -> PasskeyAssertion {
    let request = try PasskeyAuthorization.assertionRequest(options)
    return try await assertion { try await controller.performRequest(request) }
  }

  /// The passkey suggestion above the keyboard on the email field.
  func autoFill(_ options: PasskeyRequestOptions) async throws(AuthError) -> PasskeyAssertion {
    let request = try PasskeyAuthorization.assertionRequest(options)
    return try await assertion { try await controller.performAutoFillAssistedRequest(request) }
  }

  /// "Add a passkey".
  func register(_ options: PasskeyCreationOptions) async throws(AuthError) -> PasskeyRegistration {
    let request = try PasskeyAuthorization.registrationRequest(options)
    let result: ASAuthorizationResult
    do {
      result = try await controller.performRequest(request)
    } catch {
      throw PasskeyAuthorization.error(from: error, registering: true)
    }
    guard case .passkeyRegistration(let credential) = result else { throw .passkeyNotAdded }
    return try PasskeyAuthorization.registration(from: credential)
  }

  private func assertion(_ perform: () async throws -> ASAuthorizationResult) async throws(AuthError)
    -> PasskeyAssertion
  {
    let result: ASAuthorizationResult
    do {
      result = try await perform()
    } catch {
      throw PasskeyAuthorization.error(from: error, registering: false)
    }
    guard case .passkeyAssertion(let credential) = result else { throw .noPasskey }
    return PasskeyAuthorization.assertion(from: credential)
  }
}
