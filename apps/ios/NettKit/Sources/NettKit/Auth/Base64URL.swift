import Foundation

/// base64url (RFC 4648 §5) without padding, as WebAuthn JSON and PKCE use it.
public enum Base64URL {
  public static func encode(_ data: Data) -> String {
    var string = data.base64EncodedString()
    string = string.replacingOccurrences(of: "+", with: "-")
    string = string.replacingOccurrences(of: "/", with: "_")
    while string.hasSuffix("=") { string.removeLast() }
    return string
  }

  /// Decodes unpadded (or correctly padded) base64url. Standard base64's `+` and `/`, stray
  /// whitespace and impossible lengths are refused: a server field that is not base64url is a
  /// bad response, not something to guess at.
  public static func decode(_ string: String) -> Data? {
    var body = Substring(string)
    var padding = 0
    while body.hasSuffix("=") {
      body.removeLast()
      padding += 1
    }
    let allowed = Set("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_")
    guard body.allSatisfy({ allowed.contains($0) }) else { return nil }
    let remainder = body.count % 4
    if remainder == 1 { return nil }
    let needed = remainder == 0 ? 0 : 4 - remainder
    if padding != 0, padding != needed { return nil }
    let base64 =
      body.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
      + String(repeating: "=", count: needed)
    return Data(base64Encoded: base64)
  }
}
