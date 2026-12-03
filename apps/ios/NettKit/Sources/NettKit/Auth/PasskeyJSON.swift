import Foundation

// WebAuthn Level 3 JSON as GoTrue sends and expects it (auth-js lib/webauthn.js, webauthn.dom.d.ts).
// Options come in as PublicKeyCredential{Request,Creation}OptionsJSON with base64url byte fields;
// results go out as the `toJSON()` shape: base64url `id`, `rawId`, `response{…}`, `type`,
// `clientExtensionResults: {}`, `authenticatorAttachment`.

/// The relying party for nett's passkeys: the production web host (D-020), so passkeys made in
/// Safari on the web work in the app.
public let nettRelyingParty = "nett-ledger.vercel.app"

/// A credential the server allows or excludes.
public struct PasskeyCredentialDescriptor: Sendable, Equatable {
  public var id: Data
  public var transports: [String]

  public init(id: Data, transports: [String] = []) {
    self.id = id
    self.transports = transports
  }
}

/// `PublicKeyCredentialRequestOptionsJSON` with the bytes decoded.
public struct PasskeyRequestOptions: Sendable, Equatable {
  public var challenge: Data
  public var rpId: String?
  public var allowCredentials: [PasskeyCredentialDescriptor]
  /// "required", "preferred" or "discouraged"; nil when the server left it out.
  public var userVerification: String?
  /// Milliseconds.
  public var timeout: Int?

  public init(
    challenge: Data, rpId: String?, allowCredentials: [PasskeyCredentialDescriptor] = [],
    userVerification: String? = nil, timeout: Int? = nil
  ) {
    self.challenge = challenge
    self.rpId = rpId
    self.allowCredentials = allowCredentials
    self.userVerification = userVerification
    self.timeout = timeout
  }
}

/// `PublicKeyCredentialCreationOptionsJSON` with the bytes decoded.
public struct PasskeyCreationOptions: Sendable, Equatable {
  public struct RelyingParty: Sendable, Equatable {
    public var id: String?
    public var name: String
  }

  public struct User: Sendable, Equatable {
    public var id: Data
    public var name: String
    public var displayName: String
  }

  public struct Parameter: Sendable, Equatable {
    public var type: String
    /// COSE algorithm identifier (-7 = ES256, -257 = RS256).
    public var alg: Int
  }

  public struct Selection: Sendable, Equatable {
    public var authenticatorAttachment: String?
    public var residentKey: String?
    public var requireResidentKey: Bool?
    public var userVerification: String?
  }

  public var rp: RelyingParty
  public var user: User
  public var challenge: Data
  public var pubKeyCredParams: [Parameter]
  public var timeout: Int?
  public var excludeCredentials: [PasskeyCredentialDescriptor]
  public var authenticatorSelection: Selection?
  public var attestation: String?
}

/// What `…/options` answers: the options, the id to send back with the result, and when the
/// challenge stops working (unix seconds; GoTrue's default is 5 minutes).
public struct PasskeyChallenge<Options: Sendable & Equatable>: Sendable, Equatable {
  public var challengeId: String
  public var options: Options
  public var expiresAt: Int?
}

/// How the authenticator was reached. On an iPhone the platform provider answers `platform`;
/// a passkey from a nearby device (QR code) is `cross-platform`.
public enum PasskeyAttachment: String, Sendable, Equatable {
  case platform
  case crossPlatform = "cross-platform"
}

/// An assertion (sign-in) result as raw bytes, serialized as `AuthenticationResponseJSON`.
public struct PasskeyAssertion: Sendable, Equatable, Encodable {
  public var credentialId: Data
  public var clientDataJSON: Data
  public var authenticatorData: Data
  public var signature: Data
  public var userHandle: Data?
  public var attachment: PasskeyAttachment

  public init(
    credentialId: Data, clientDataJSON: Data, authenticatorData: Data, signature: Data,
    userHandle: Data?, attachment: PasskeyAttachment = .platform
  ) {
    self.credentialId = credentialId
    self.clientDataJSON = clientDataJSON
    self.authenticatorData = authenticatorData
    self.signature = signature
    self.userHandle = userHandle
    self.attachment = attachment
  }

  private enum ResponseKeys: String, CodingKey {
    case clientDataJSON, authenticatorData, signature, userHandle
  }

  public func encode(to encoder: any Encoder) throws {
    var container = encoder.container(keyedBy: CredentialKeys.self)
    let id = Base64URL.encode(credentialId)
    try container.encode(id, forKey: .id)
    try container.encode(id, forKey: .rawId)
    var response = container.nestedContainer(keyedBy: ResponseKeys.self, forKey: .response)
    try response.encode(Base64URL.encode(clientDataJSON), forKey: .clientDataJSON)
    try response.encode(Base64URL.encode(authenticatorData), forKey: .authenticatorData)
    try response.encode(Base64URL.encode(signature), forKey: .signature)
    // An empty user handle is "none" (auth-js leaves it out too).
    if let userHandle, !userHandle.isEmpty {
      try response.encode(Base64URL.encode(userHandle), forKey: .userHandle)
    }
    try container.encode("public-key", forKey: .type)
    try container.encode(EmptyJSONObject(), forKey: .clientExtensionResults)
    try container.encode(attachment.rawValue, forKey: .authenticatorAttachment)
  }
}

/// A registration (add a passkey) result as raw bytes, serialized as `RegistrationResponseJSON`.
public struct PasskeyRegistration: Sendable, Equatable, Encodable {
  public var credentialId: Data
  public var clientDataJSON: Data
  public var attestationObject: Data
  public var transports: [String]
  public var attachment: PasskeyAttachment

  public init(
    credentialId: Data, clientDataJSON: Data, attestationObject: Data, transports: [String] = [],
    attachment: PasskeyAttachment = .platform
  ) {
    self.credentialId = credentialId
    self.clientDataJSON = clientDataJSON
    self.attestationObject = attestationObject
    self.transports = transports
    self.attachment = attachment
  }

  private enum ResponseKeys: String, CodingKey {
    case clientDataJSON, attestationObject, transports
  }

  public func encode(to encoder: any Encoder) throws {
    var container = encoder.container(keyedBy: CredentialKeys.self)
    let id = Base64URL.encode(credentialId)
    try container.encode(id, forKey: .id)
    try container.encode(id, forKey: .rawId)
    var response = container.nestedContainer(keyedBy: ResponseKeys.self, forKey: .response)
    try response.encode(Base64URL.encode(clientDataJSON), forKey: .clientDataJSON)
    try response.encode(Base64URL.encode(attestationObject), forKey: .attestationObject)
    if !transports.isEmpty { try response.encode(transports, forKey: .transports) }
    try container.encode("public-key", forKey: .type)
    try container.encode(EmptyJSONObject(), forKey: .clientExtensionResults)
    try container.encode(attachment.rawValue, forKey: .authenticatorAttachment)
  }
}

/// A passkey on the account (`GET /passkeys`, and the answer to verify and rename).
public struct PasskeyInfo: Sendable, Equatable, Identifiable, Decodable {
  public var id: String
  public var friendlyName: String?
  public var createdAt: String
  public var lastUsedAt: String?

  public init(id: String, friendlyName: String?, createdAt: String, lastUsedAt: String?) {
    self.id = id
    self.friendlyName = friendlyName
    self.createdAt = createdAt
    self.lastUsedAt = lastUsedAt
  }

  enum CodingKeys: String, CodingKey {
    case id
    case friendlyName = "friendly_name"
    case createdAt = "created_at"
    case lastUsedAt = "last_used_at"
  }
}

private enum CredentialKeys: String, CodingKey {
  case id, rawId, response, type, clientExtensionResults, authenticatorAttachment
}

/// `{}`.
private struct EmptyJSONObject: Encodable {
  func encode(to encoder: any Encoder) throws {
    _ = encoder.container(keyedBy: CredentialKeys.self)
  }
}

// MARK: - Decoding GoTrue's options

/// A base64url string field, decoded strictly.
private struct Base64URLBytes: Decodable {
  let data: Data

  init(from decoder: any Decoder) throws {
    let string = try decoder.singleValueContainer().decode(String.self)
    guard let data = Base64URL.decode(string) else {
      throw DecodingError.dataCorrupted(
        .init(codingPath: decoder.codingPath, debugDescription: "not base64url"))
    }
    self.data = data
  }
}

private struct DescriptorWire: Decodable {
  let id: Base64URLBytes
  let type: String?
  let transports: [String]?

  var descriptor: PasskeyCredentialDescriptor {
    PasskeyCredentialDescriptor(id: id.data, transports: transports ?? [])
  }
}

private struct RequestOptionsWire: Decodable {
  let challenge: Base64URLBytes
  let rpId: String?
  let allowCredentials: [DescriptorWire]?
  let userVerification: String?
  let timeout: Int?
}

private struct CreationOptionsWire: Decodable {
  struct RP: Decodable {
    let id: String?
    let name: String
  }

  struct User: Decodable {
    let id: Base64URLBytes
    let name: String
    let displayName: String
  }

  struct Param: Decodable {
    let type: String
    let alg: Int
  }

  struct Selection: Decodable {
    let authenticatorAttachment: String?
    let residentKey: String?
    let requireResidentKey: Bool?
    let userVerification: String?
  }

  let rp: RP
  let user: User
  let challenge: Base64URLBytes
  let pubKeyCredParams: [Param]
  let timeout: Int?
  let excludeCredentials: [DescriptorWire]?
  let authenticatorSelection: Selection?
  let attestation: String?
}

private struct ChallengeWire<Options: Decodable>: Decodable {
  let challengeId: String
  let options: Options
  let expiresAt: Int?

  enum CodingKeys: String, CodingKey {
    case challengeId = "challenge_id"
    case options
    case expiresAt = "expires_at"
  }
}

extension PasskeyChallenge where Options == PasskeyRequestOptions {
  /// `POST /passkeys/authentication/options` → `{ challenge_id, options, expires_at }`.
  public init(authenticationJSON data: Data) throws(AuthError) {
    guard let wire = try? JSONDecoder().decode(ChallengeWire<RequestOptionsWire>.self, from: data),
      !wire.challengeId.isEmpty, !wire.options.challenge.data.isEmpty
    else { throw .invalidResponse }
    let options = wire.options
    self.init(
      challengeId: wire.challengeId,
      options: PasskeyRequestOptions(
        challenge: options.challenge.data, rpId: options.rpId,
        allowCredentials: (options.allowCredentials ?? []).map(\.descriptor),
        userVerification: options.userVerification, timeout: options.timeout),
      expiresAt: wire.expiresAt)
  }
}

extension PasskeyChallenge where Options == PasskeyCreationOptions {
  /// `POST /passkeys/registration/options` → `{ challenge_id, options, expires_at }`.
  public init(registrationJSON data: Data) throws(AuthError) {
    guard let wire = try? JSONDecoder().decode(ChallengeWire<CreationOptionsWire>.self, from: data),
      !wire.challengeId.isEmpty, !wire.options.challenge.data.isEmpty,
      !wire.options.user.id.data.isEmpty
    else { throw .invalidResponse }
    let o = wire.options
    let selection = o.authenticatorSelection.map {
      PasskeyCreationOptions.Selection(
        authenticatorAttachment: $0.authenticatorAttachment, residentKey: $0.residentKey,
        requireResidentKey: $0.requireResidentKey, userVerification: $0.userVerification)
    }
    self.init(
      challengeId: wire.challengeId,
      options: PasskeyCreationOptions(
        rp: .init(id: o.rp.id, name: o.rp.name),
        user: .init(id: o.user.id.data, name: o.user.name, displayName: o.user.displayName),
        challenge: o.challenge.data,
        pubKeyCredParams: o.pubKeyCredParams.map { .init(type: $0.type, alg: $0.alg) },
        timeout: o.timeout,
        excludeCredentials: (o.excludeCredentials ?? []).map(\.descriptor),
        authenticatorSelection: selection,
        attestation: o.attestation),
      expiresAt: wire.expiresAt)
  }
}
