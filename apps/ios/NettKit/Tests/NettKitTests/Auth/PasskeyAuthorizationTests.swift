#if canImport(AuthenticationServices)
  import AuthenticationServices
  import Foundation
  import Testing

  @testable import NettKit

  /// Building the platform requests needs no entitlement, so it is testable on a Mac. Running the
  /// ceremony (and so turning real credential objects into JSON) needs a device.
  @Suite("Auth: AuthenticationServices requests")
  struct PasskeyAuthorizationTests {
    @Test("a sign-in request carries the challenge, the allowed credentials and the preference")
    func assertionRequest() throws {
      let challenge = try PasskeyChallenge(authenticationJSON: try KitRepo.fixture("auth/passkey-authentication-options.json"))
      let request = try PasskeyAuthorization.assertionRequest(challenge.options)
      #expect(request.relyingPartyIdentifier == "nett-ledger.vercel.app")
      #expect(request.challenge == Data(0..<32))
      #expect(request.allowedCredentials.map(\.credentialID) == [Data([0xFF, 0xEE, 0xDD])])
      #expect(request.userVerificationPreference == .preferred)
    }

    @Test("a discoverable sign-in request allows any passkey for the server's relying party")
    func discoverable() throws {
      let request = try PasskeyAuthorization.assertionRequest(
        PasskeyRequestOptions(challenge: Data([1, 2]), rpId: "nett-ledger.vercel.app"))
      #expect(request.allowedCredentials.isEmpty)
      #expect(request.relyingPartyIdentifier == "nett-ledger.vercel.app")
    }

    @Test(
      "the relying party is the server's rpId, never a constant in the app",
      arguments: ["nett-ledger.vercel.app", "nettledger.com", "staging.example.test"])
    func serverRelyingParty(rpId: String) throws {
      let assertion = try PasskeyAuthorization.assertionRequest(PasskeyRequestOptions(challenge: Data([1]), rpId: rpId))
      #expect(assertion.relyingPartyIdentifier == rpId)
      var creation = try PasskeyChallenge(
        registrationJSON: try KitRepo.fixture("auth/passkey-registration-options.json")).options
      creation.rp.id = rpId
      #expect(try PasskeyAuthorization.registrationRequest(creation).relyingPartyIdentifier == rpId)
    }

    @Test("a recorded GoTrue options body: the request uses its rpId as sent")
    func recordedRelyingParty() throws {
      let fixture = try KitRepo.fixture("auth/passkey-authentication-options.json")
      let options = try #require(KitJSON.object(fixture)?["options"] as? [String: Any])
      let challenge = try PasskeyChallenge(authenticationJSON: fixture)
      let request = try PasskeyAuthorization.assertionRequest(challenge.options)
      #expect(request.relyingPartyIdentifier == options["rpId"] as? String)
    }

    @Test("an add-a-passkey request carries user, challenge, exclusions and preferences")
    func registrationRequest() throws {
      let challenge = try PasskeyChallenge(registrationJSON: try KitRepo.fixture("auth/passkey-registration-options.json"))
      let request = try PasskeyAuthorization.registrationRequest(challenge.options)
      #expect(request.relyingPartyIdentifier == "nett-ledger.vercel.app")
      #expect(request.challenge == challenge.options.challenge)
      #expect(request.name == "person@example.com")
      #expect(request.displayName == "person@example.com")
      #expect(request.userID == challenge.options.user.id)
      #expect(request.userVerificationPreference == .preferred)
      #expect(request.attestationPreference == .none)
      #expect(request.excludedCredentials?.map(\.credentialID) == [Data([1, 2, 3])])
    }

    @Test(
      "options without a usable relying party are refused: an app has no origin to fall back on",
      arguments: [nil, "", "https://nett-ledger.vercel.app", "nett-ledger.vercel.app/", "nett-ledger.vercel.app:443", "localhost"]
        as [String?])
    func unusableRelyingParty(rpId: String?) throws {
      #expect(throws: AuthError.invalidResponse) {
        try PasskeyAuthorization.assertionRequest(PasskeyRequestOptions(challenge: Data([1]), rpId: rpId))
      }
      var creation = try PasskeyChallenge(
        registrationJSON: try KitRepo.fixture("auth/passkey-registration-options.json")).options
      creation.rp.id = rpId
      #expect(throws: AuthError.invalidResponse) { try PasskeyAuthorization.registrationRequest(creation) }
    }

    @Test("the server's rpId is used lower-cased (host names have no case)")
    func lowerCased() throws {
      let request = try PasskeyAuthorization.assertionRequest(
        PasskeyRequestOptions(challenge: Data([1]), rpId: "NETT-LEDGER.vercel.app"))
      #expect(request.relyingPartyIdentifier == "nett-ledger.vercel.app")
    }

    @Test("the system's errors map like their codes: cancel stays quiet")
    func systemErrors() {
      #expect(PasskeyAuthorization.error(from: ASAuthorizationError(.canceled), registering: false) == .passkeyCancelled)
      #expect(PasskeyAuthorization.error(from: ASAuthorizationError(.failed), registering: false) == .noPasskey)
      #expect(PasskeyAuthorization.error(from: ASAuthorizationError(.matchedExcludedCredential), registering: true) == .passkeyAlreadyAdded)
      struct Other: Error {}
      #expect(PasskeyAuthorization.error(from: Other(), registering: true) == .passkeyNotAdded)
    }

    @Test("the raw codes used for mapping are Apple's")
    func codesMatch() {
      #expect(AuthError.AuthorizationErrorCode.canceled == ASAuthorizationError.Code.canceled.rawValue)
      #expect(AuthError.AuthorizationErrorCode.notInteractive == ASAuthorizationError.Code.notInteractive.rawValue)
      #expect(AuthError.AuthorizationErrorCode.matchedExcludedCredential == ASAuthorizationError.Code.matchedExcludedCredential.rawValue)
      #expect(
        AuthError.AuthorizationErrorCode.deviceNotConfiguredForPasskeyCreation
          == ASAuthorizationError.Code.deviceNotConfiguredForPasskeyCreation.rawValue)
      #expect(PasskeyAuthorization.attachment(.crossPlatform) == .crossPlatform)
      #expect(PasskeyAuthorization.attachment(.platform) == .platform)
    }
  }
#endif
