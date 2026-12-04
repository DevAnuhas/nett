import Foundation

/// Helpers shared by the Timeline, Add and Import view models.
enum MoneyFeatures {
  /// The words to show for a failed call: the API's own message, else a generic one (anything
  /// else thrown is a bug, never shown raw). Nil for a cancellation (a view went away, a refresh
  /// was let go): that is not a failure and says nothing.
  static func message(_ error: any Error) -> String? {
    if error is CancellationError { return nil }
    return (error as? APIError)?.userMessage ?? APIError.server("").userMessage
  }
}
