import Foundation

/// Helpers shared by the Timeline, Add and Import view models.
enum MoneyFeatures {
  /// The words to show for a failed call: the API's own message, else a generic one (anything
  /// else thrown is a bug, never shown raw).
  static func message(_ error: any Error) -> String {
    (error as? APIError)?.userMessage ?? APIError.server("").userMessage
  }
}
