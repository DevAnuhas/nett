import Foundation
import Observation

/// The "Add account" sheet: the form, the bank and wallet lists, and creating the place.
@Observable
@MainActor
public final class AddAccountModel {
  private let api: any NettAPI
  public var form: AddAccountForm
  public private(set) var institutions: [InstitutionView] = []
  public private(set) var isLoading = false
  public private(set) var loadError: APIError?
  public private(set) var isSaving = false

  public init(api: any NettAPI, kind: AddAccountForm.Kind = .bank) {
    self.api = api
    form = AddAccountForm(kind: kind)
  }

  public func load() async {
    isLoading = true
    defer { isLoading = false }
    let api = self.api
    do {
      institutions = try await api.institutions()
      loadError = nil
    } catch {
      guard let failure = placesFailure(error) else { return }
      loadError = failure
    }
  }

  /// The institutions the picker offers for the form's kind, in list order.
  public var options: [InstitutionView] {
    institutions.filter { $0.kind == form.kind.institutionKind }
  }

  /// The chosen institution, if it is in the list.
  public var chosen: InstitutionView? {
    form.bankCode.flatMap { code in institutions.first { $0.code == code } }
  }

  /// Creates the place. Call after `form.validate()` succeeded; the server checks it again.
  public func create(_ input: CreateAccountInput) async throws(APIError) -> AccountSummary {
    guard !isSaving else { throw .conflict("Already adding this account.") }
    isSaving = true
    defer { isSaving = false }
    let api = self.api
    return try await placesCall { try await api.createAccount(input) }
  }
}
