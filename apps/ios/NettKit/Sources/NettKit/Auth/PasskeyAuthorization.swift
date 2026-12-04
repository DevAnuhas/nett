#if canImport(AuthenticationServices)
  import AuthenticationServices
  import Foundation

  /// Builds the platform passkey requests from GoTrue's options and turns the system's credential
  /// objects into the JSON GoTrue verifies. No UIKit: presenting `ASAuthorizationController`
  /// (and its anchor) is the app's job.
  ///
  /// The relying party is always the one the server names (`rpId`, `rp.id`), never a constant in
  /// the app: today and for good `nett-ledger.vercel.app`, the host existing passkeys are bound to
  /// (owner, 4 Dec 2026). `GoTrueClient` has already refused options naming a relying party that is
  /// not one of the app's `webcredentials` domains (`GoTrueConfig.passkeyRelyingParties`); iOS
  /// refuses one too. Here only its shape is checked.
  public enum PasskeyAuthorization {
    /// A sign-in request (`performRequests()` for the button, `performAutoFillAssistedRequests()`
    /// for the email field). Throws `.invalidResponse` when GoTrue names no usable relying party.
    public static func assertionRequest(
      _ options: PasskeyRequestOptions
    ) throws(AuthError) -> ASAuthorizationPlatformPublicKeyCredentialAssertionRequest {
      let provider = ASAuthorizationPlatformPublicKeyCredentialProvider(
        relyingPartyIdentifier: try relyingParty(options.rpId))
      let request = provider.createCredentialAssertionRequest(challenge: options.challenge)
      request.allowedCredentials = options.allowCredentials.map {
        ASAuthorizationPlatformPublicKeyCredentialDescriptor(credentialID: $0.id)
      }
      if let preference = options.userVerification {
        request.userVerificationPreference = .init(rawValue: preference)
      }
      return request
    }

    /// An add-a-passkey request. GoTrue asks for a resident key; the platform authenticator always
    /// makes one.
    public static func registrationRequest(
      _ options: PasskeyCreationOptions
    ) throws(AuthError) -> ASAuthorizationPlatformPublicKeyCredentialRegistrationRequest {
      let provider = ASAuthorizationPlatformPublicKeyCredentialProvider(
        relyingPartyIdentifier: try relyingParty(options.rp.id))
      let request = provider.createCredentialRegistrationRequest(
        challenge: options.challenge, name: options.user.name, userID: options.user.id)
      request.displayName = options.user.displayName
      if let preference = options.authenticatorSelection?.userVerification {
        request.userVerificationPreference = .init(rawValue: preference)
      }
      if let attestation = options.attestation {
        request.attestationPreference = .init(rawValue: attestation)
      }
      request.excludedCredentials = options.excludeCredentials.map {
        ASAuthorizationPlatformPublicKeyCredentialDescriptor(credentialID: $0.id)
      }
      return request
    }

    /// The sheet's sign-in result, as GoTrue's `AuthenticationResponseJSON` input.
    public static func assertion(
      from credential: ASAuthorizationPlatformPublicKeyCredentialAssertion
    ) -> PasskeyAssertion {
      PasskeyAssertion(
        credentialId: credential.credentialID,
        clientDataJSON: credential.rawClientDataJSON,
        authenticatorData: credential.rawAuthenticatorData,
        signature: credential.signature,
        userHandle: credential.userID,
        attachment: attachment(credential.attachment))
    }

    /// The sheet's add-a-passkey result, as GoTrue's `RegistrationResponseJSON` input.
    public static func registration(
      from credential: ASAuthorizationPlatformPublicKeyCredentialRegistration
    ) throws(AuthError) -> PasskeyRegistration {
      guard let attestation = credential.rawAttestationObject else { throw .passkeyNotAdded }
      return PasskeyRegistration(
        credentialId: credential.credentialID,
        clientDataJSON: credential.rawClientDataJSON,
        attestationObject: attestation,
        attachment: attachment(credential.attachment))
    }

    /// What a failed `ASAuthorizationController` means for the person (cancel stays quiet).
    public static func error(from error: any Error, registering: Bool) -> AuthError {
      let code = (error as? ASAuthorizationError)?.errorCode ?? ASAuthorizationError.Code.failed.rawValue
      return AuthError(authorizationErrorCode: code, registering: registering)
    }

    static func attachment(_ attachment: ASAuthorizationPublicKeyCredentialAttachment) -> PasskeyAttachment {
      attachment == .crossPlatform ? .crossPlatform : .platform
    }

    /// The server's relying party id, lower-cased. A web page may leave it out (the browser then
    /// uses its own origin), but an app has no origin to fall back on, so a missing id, or one that
    /// is not a plain host name, is refused.
    static func relyingParty(_ id: String?) throws(AuthError) -> String {
      guard let host = id?.lowercased(), HostName.isValid(host) else { throw .invalidResponse }
      return host
    }
  }
#endif
