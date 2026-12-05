import Foundation

// Explore the demo (docs/ios/API.md "Demo"): the app API's POST /v1/demo/session, the web's demo
// sign-in minted on the server only for the demo workspace (packages/app-api/src/demo.ts).

/// `POST /v1/demo/session`: the demo account's one-time sign-in. The app verifies it with Auth
/// itself (`GoTrueClient.verifyTokenHash`), as it does a sign-in link's token.
public struct DemoSession: Codable, Hashable, Sendable {
  /// What the token is: only ever a magic link to the existing demo account. Any other value is a
  /// decoding error, never a session.
  public enum TokenType: String, Codable, Hashable, Sendable {
    case magiclink
  }

  public var tokenHash: String
  public var type: TokenType

  public init(tokenHash: String, type: TokenType) {
    self.tokenHash = tokenHash
    self.type = type
  }
}
