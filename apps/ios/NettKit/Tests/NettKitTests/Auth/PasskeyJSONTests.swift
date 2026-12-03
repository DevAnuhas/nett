import Foundation
import Testing

@testable import NettKit

@Suite("Auth: passkey JSON")
struct PasskeyJSONTests {
  @Test("sign-in options decode with their bytes")
  func requestOptions() throws {
    let challenge = try PasskeyChallenge(authenticationJSON: try KitRepo.fixture("auth/passkey-authentication-options.json"))
    #expect(challenge.challengeId == "7d3f0c2a-1b4e-4c6d-9a8b-000000000001")
    #expect(challenge.expiresAt == 1_796_000_300)
    #expect(
      challenge.options
        == PasskeyRequestOptions(
          challenge: Data(0..<32), rpId: "nett-ledger.vercel.app",
          allowCredentials: [PasskeyCredentialDescriptor(id: Data([0xFF, 0xEE, 0xDD]), transports: ["internal", "hybrid"])],
          userVerification: "preferred", timeout: 300_000))
  }

  @Test("discoverable sign-in: no allowCredentials, no rpId, no timeout is fine")
  func minimalRequestOptions() throws {
    let json = #"{"challenge_id":"c","options":{"challenge":"AQID"}}"#
    let challenge = try PasskeyChallenge(authenticationJSON: Data(json.utf8))
    #expect(challenge.options == PasskeyRequestOptions(challenge: Data([1, 2, 3]), rpId: nil))
    #expect(challenge.expiresAt == nil)
  }

  @Test("add-a-passkey options decode with user id, params, exclusions and selection")
  func creationOptions() throws {
    let challenge = try PasskeyChallenge(registrationJSON: try KitRepo.fixture("auth/passkey-registration-options.json"))
    let o = challenge.options
    #expect(o.rp == .init(id: "nett-ledger.vercel.app", name: "nett"))
    #expect(o.user.id == Data(uuidBytes(GoTrueSamples.userId)))
    #expect(o.user.name == "person@example.com")
    #expect(o.user.displayName == "person@example.com")
    #expect(o.challenge == Data((0..<32).reversed()))
    #expect(o.pubKeyCredParams.map(\.alg) == [-7, -257])
    #expect(o.excludeCredentials == [PasskeyCredentialDescriptor(id: Data([1, 2, 3]))])
    #expect(o.authenticatorSelection?.residentKey == "required")
    #expect(o.authenticatorSelection?.requireResidentKey == true)
    #expect(o.authenticatorSelection?.userVerification == "preferred")
    #expect(o.attestation == "none")
    #expect(o.timeout == 300_000)
  }

  func uuidBytes(_ string: String) -> [UInt8] {
    let uuid = UUID(uuidString: string)!.uuid
    return withUnsafeBytes(of: uuid) { Array($0) }
  }

  @Test(
    "options that are not what GoTrue sends are an invalid response",
    arguments: [
      #"{}"#,
      #"{"challenge_id":"","options":{"challenge":"AQID"}}"#,
      #"{"challenge_id":"c","options":{"challenge":""}}"#,
      #"{"challenge_id":"c","options":{"challenge":"AQ+D"}}"#,
      #"{"challenge_id":"c","options":{"challenge":"AQID","allowCredentials":[{"id":"!!","type":"public-key"}]}}"#,
      #"{"challenge_id":"c","options":{"publicKey":{"challenge":"AQID"}}}"#,
    ])
  func badRequestOptions(json: String) {
    #expect(throws: AuthError.invalidResponse) { try PasskeyChallenge(authenticationJSON: Data(json.utf8)) }
  }

  @Test("creation options without a user id or with a bad one are refused")
  func badCreationOptions() {
    let noUserId = #"{"challenge_id":"c","options":{"rp":{"name":"nett"},"user":{"id":"","name":"n","displayName":"n"},"challenge":"AQID","pubKeyCredParams":[]}}"#
    #expect(throws: AuthError.invalidResponse) { try PasskeyChallenge(registrationJSON: Data(noUserId.utf8)) }
    let badUserId = #"{"challenge_id":"c","options":{"rp":{"name":"nett"},"user":{"id":"a/b","name":"n","displayName":"n"},"challenge":"AQID","pubKeyCredParams":[]}}"#
    #expect(throws: AuthError.invalidResponse) { try PasskeyChallenge(registrationJSON: Data(badUserId.utf8)) }
  }

  @Test("an assertion serializes as WebAuthn L3 AuthenticationResponseJSON, byte for byte")
  func assertionJSON() throws {
    let assertion = PasskeyAssertion(
      credentialId: Data([0xFB, 0xFF, 0x00]), clientDataJSON: Data(#"{"type":"webauthn.get"}"#.utf8),
      authenticatorData: Data(repeating: 0xAB, count: 37), signature: Data([0x30, 0x45]),
      userHandle: Data(uuidBytes(GoTrueSamples.userId)))
    let data = try HTTPRequestBuilder.jsonEncoder().encode(assertion)
    let expected = """
      {"authenticatorAttachment":"platform","clientExtensionResults":{},"id":"-_8A","rawId":"-_8A",\
      "response":{"authenticatorData":"q6urq6urq6urq6urq6urq6urq6urq6urq6urq6urq6urq6urqw",\
      "clientDataJSON":"eyJ0eXBlIjoid2ViYXV0aG4uZ2V0In0","signature":"MEU","userHandle":"AAAAAAAAQACAAAAAAAAAAQ"},\
      "type":"public-key"}
      """
    #expect(String(decoding: data, as: UTF8.self) == expected)
  }

  @Test("no user handle, or an empty one, is left out; a QR-code passkey is cross-platform")
  func assertionOptionalFields() throws {
    for handle in [nil, Data()] as [Data?] {
      let assertion = PasskeyAssertion(
        credentialId: Data([1]), clientDataJSON: Data([2]), authenticatorData: Data([3]), signature: Data([4]),
        userHandle: handle, attachment: .crossPlatform)
      let json = try #require(KitJSON.object(try JSONEncoder().encode(assertion)))
      #expect((json["response"] as? NSDictionary)?["userHandle"] == nil)
      #expect(json["authenticatorAttachment"] as? String == "cross-platform")
    }
  }

  @Test("a registration serializes as RegistrationResponseJSON, with transports when known")
  func registrationJSON() throws {
    let registration = PasskeyRegistration(
      credentialId: Data([1, 2, 3, 4]), clientDataJSON: Data(#"{"type":"webauthn.create"}"#.utf8),
      attestationObject: Data([0xA3, 0x63]), transports: ["internal", "hybrid"])
    let data = try HTTPRequestBuilder.jsonEncoder().encode(registration)
    let expected = """
      {"authenticatorAttachment":"platform","clientExtensionResults":{},"id":"AQIDBA","rawId":"AQIDBA",\
      "response":{"attestationObject":"o2M","clientDataJSON":"eyJ0eXBlIjoid2ViYXV0aG4uY3JlYXRlIn0",\
      "transports":["internal","hybrid"]},"type":"public-key"}
      """
    #expect(String(decoding: data, as: UTF8.self) == expected)
    let plain = PasskeyRegistration(credentialId: Data([1]), clientDataJSON: Data([2]), attestationObject: Data([3]))
    let json = try #require(KitJSON.object(try JSONEncoder().encode(plain)))
    #expect((json["response"] as? NSDictionary)?["transports"] == nil)
  }

  @Test("bytes survive a round trip: options in, the same bytes out")
  func roundTrip() throws {
    let challenge = try PasskeyChallenge(authenticationJSON: try KitRepo.fixture("auth/passkey-authentication-options.json"))
    let credentialId = try #require(challenge.options.allowCredentials.first?.id)
    let assertion = PasskeyAssertion(
      credentialId: credentialId, clientDataJSON: challenge.options.challenge, authenticatorData: Data(),
      signature: Data(), userHandle: nil)
    let json = try #require(KitJSON.object(try JSONEncoder().encode(assertion)))
    #expect(json["id"] as? String == "_-7d")
    let clientData = (json["response"] as? NSDictionary)?["clientDataJSON"] as? String
    #expect(clientData == "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8")
  }

  @Test("passkeys on the account decode, with and without optional fields")
  func passkeyList() throws {
    let list = try JSONDecoder().decode([PasskeyInfo].self, from: try KitRepo.fixture("auth/passkeys-list.json"))
    #expect(list.count == 2)
    #expect(list[0] == PasskeyInfo(id: "5a8e2f10-3c4d-4e5f-8a9b-000000000001", friendlyName: "iPhone", createdAt: "2026-11-20T10:00:00Z", lastUsedAt: "2026-12-01T08:30:00Z"))
    #expect(list[1].friendlyName == nil)
    #expect(list[1].lastUsedAt == nil)
  }
}
