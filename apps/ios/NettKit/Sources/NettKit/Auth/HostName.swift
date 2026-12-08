import Foundation

/// A plain DNS host name, as the app's configuration and GoTrue's passkey options carry them.
enum HostName {
  /// Lower-case letters, digits, `-` and `.`, at least one dot, no empty label, no label starting
  /// or ending with `-` (RFC 1123). No scheme, port, path or user: `nettledger.com`, not
  /// `https://nettledger.com/`.
  static func isValid(_ host: String) -> Bool {
    guard host.count <= 253, host.contains(".") else { return false }
    return host.split(separator: ".", omittingEmptySubsequences: false).allSatisfy { label in
      !label.isEmpty && label.count <= 63 && !label.hasPrefix("-") && !label.hasSuffix("-")
        && label.unicodeScalars.allSatisfy { scalar in
          switch scalar {
          case "a"..."z", "0"..."9", "-": true
          default: false
          }
        }
    }
  }
}
