import Foundation
import Observation

/// Setup's first step: the accounts already added (the cash wallet aside, it is always there).
///
/// A failed read ends in its reason with Try again, never an endless spinner (UX audit, 9 Dec 2026: the
/// step used to swallow the failure and spin for good). A later failure keeps the list shown and
/// says so under it.
@Observable
@MainActor
public final class SetupAccountsModel {
  private let api: any NettAPI
  /// Nil until the first read works.
  public private(set) var accounts: [AccountSummary]?
  public private(set) var isLoading = false
  /// Why the last read failed, in words; nil once one works. A cancelled read sets nothing.
  public private(set) var loadError: String?

  public init(api: any NettAPI) {
    self.api = api
  }

  /// The title over the reason when the list couldn't be read (proposed).
  public static let loadFailed = "Couldn't load your accounts"

  /// Reads the accounts (first, after a sheet closed, or Try again). One read at a time.
  public func load() async {
    guard !isLoading else { return }
    isLoading = true
    defer { isLoading = false }
    do {
      accounts = try await api.accounts().accounts.filter { $0.kind != .cash }
      loadError = nil
    } catch {
      // A read cancelled as the step went away is no failure, whatever it threw.
      guard !Task.isCancelled, let message = APIError.userMessage(for: error) else { return }
      loadError = message
    }
  }
}
