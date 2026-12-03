import CryptoKit
import Foundation
import Security

/// A PKCE pair (RFC 7636): the secret verifier the app keeps and the S256 challenge GoTrue gets
/// with the email request. An intercepted `nett://auth/callback?code=…` is useless without the
/// verifier, which never leaves this iPhone.
public struct PKCE: Sendable, Equatable, CustomStringConvertible, CustomDebugStringConvertible {
  /// What auth-js sends and GoTrue expects (lower case).
  public static let method = "s256"
  /// RFC 7636 §4.1: 43 to 128 characters; we use 64.
  public static let verifierLength = 64
  /// RFC 7636 §4.1 unreserved characters.
  static let alphabet = Array("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")

  public let verifier: String
  public let challenge: String

  /// A pair for a verifier you already have (a stored pending sign-in, or a test vector).
  public init(verifier: String) {
    self.verifier = verifier
    challenge = Self.challenge(for: verifier)
  }

  /// A fresh pair from the system's secure random generator.
  public static func generate() throws -> PKCE {
    PKCE(verifier: try randomVerifier())
  }

  /// BASE64URL(SHA256(ASCII(verifier))), no padding.
  public static func challenge(for verifier: String) -> String {
    Base64URL.encode(Data(SHA256.hash(data: Data(verifier.utf8))))
  }

  /// 64 characters drawn uniformly from the unreserved alphabet. Bytes are drawn from
  /// `SecRandomCopyBytes`; values that would bias the modulo are thrown away and drawn again.
  static func randomVerifier(
    length: Int = verifierLength,
    random: (inout [UInt8]) -> OSStatus = { SecRandomCopyBytes(kSecRandomDefault, $0.count, &$0) }
  ) throws -> String {
    let count = alphabet.count
    let limit = 256 - (256 % count)  // 198: the largest multiple of 66 that fits in a byte
    var characters: [Character] = []
    characters.reserveCapacity(length)
    var buffer = [UInt8](repeating: 0, count: length * 2)
    while characters.count < length {
      let status = random(&buffer)
      guard status == errSecSuccess else { throw PKCEError.randomUnavailable(status) }
      for byte in buffer where Int(byte) < limit && characters.count < length {
        characters.append(alphabet[Int(byte) % count])
      }
    }
    return String(characters)
  }

  /// Never print the verifier: it is a secret for 15 minutes.
  public var description: String { "PKCE(challenge: \(challenge), verifier: <redacted>)" }
  public var debugDescription: String { description }
}

public enum PKCEError: Error, Equatable, Sendable {
  case randomUnavailable(OSStatus)
}
