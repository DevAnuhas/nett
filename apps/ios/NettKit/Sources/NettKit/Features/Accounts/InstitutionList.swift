import Foundation
import Observation

/// Where the bank and wallet list is, for a picker whose list is still empty (UX audit, 9 Dec 2026): a
/// spinner while the first read runs, the reason and Try again once it failed. Before, a failed
/// read left the picker spinning for good and Edit showed the catalogue's code ("combank").
public enum InstitutionListState: Equatable, Sendable {
  case loading
  case loaded
  /// The read failed and nothing is listed: the reason, in words.
  case failed(String)
}

/// The banks and wallets the Add account and Edit account pickers offer, read once per sheet.
@Observable
@MainActor
public final class InstitutionList {
  private let api: any NettAPI
  public private(set) var institutions: [InstitutionView] = []
  public private(set) var isLoading = false
  public private(set) var hasLoaded = false
  /// The last read's failure; cleared by a read that works. A cancelled read sets nothing.
  public private(set) var loadError: APIError?

  public init(api: any NettAPI) {
    self.api = api
  }

  /// Reads the list. A read already in flight is not started twice: this call returns and that
  /// read sets the list.
  public func load() async {
    guard !isLoading else { return }
    isLoading = true
    defer { isLoading = false }
    let api = self.api
    do {
      institutions = try await api.institutions()
      loadError = nil
      hasLoaded = true
    } catch {
      guard let failure = placesFailure(error) else { return }
      loadError = failure
    }
  }

  /// Nothing read, nothing in flight and no failure to show: before the first read, or after a read
  /// that was cancelled. A sheet's first read runs in its `.task`, which iOS cancels when the bank
  /// picker is pushed over the sheet; the picker then showed `.loading` with nothing running and
  /// spun for good (review of #117, 10 Dec 2026). A picker that sees this starts `load()` again.
  /// After a failure it is false: the reason and Try again are shown instead, never a retry loop.
  public var needsLoad: Bool { !hasLoaded && !isLoading && loadError == nil }

  /// What a picker shows while it has nothing to list. A failure counts only while nothing was
  /// read: a list already shown stays usable when a later read fails.
  public var state: InstitutionListState {
    if let loadError, institutions.isEmpty { return .failed(loadError.userMessage) }
    return hasLoaded ? .loaded : .loading
  }

  /// The institutions of one kind, in list order.
  public func options(_ kind: InstitutionKind) -> [InstitutionView] {
    institutions.filter { $0.kind == kind }
  }

  /// The institution with this code, once the list has it.
  public func institution(code: String?) -> InstitutionView? {
    code.flatMap { code in institutions.first { $0.code == code } }
  }

  /// What a bank or wallet row says for `code`: its name once it is known, "Loading…" while the list
  /// loads, that the list couldn't load once it failed, else the chooser's words. Never the
  /// catalogue's code (UX audit, 9 Dec 2026). `name` is the name known without the list (the account's own
  /// screen may have read it already). Pure.
  public static func rowValue(code: String?, name: String?, state: InstitutionListState, kind: InstitutionKind) -> String {
    let copy = InstitutionSearch.copy(kind)
    if let name { return name }
    guard code != nil else { return copy.choose }
    switch state {
    case .loading: return InstitutionSearch.loading
    case .failed: return copy.loadFailed
    // A code the catalogue no longer lists: choosing again is the way forward.
    case .loaded: return copy.choose
    }
  }
}
