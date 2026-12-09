import Foundation
import Observation

/// The "Add account" sheet: the form, the bank and wallet lists, and creating the place.
@Observable
@MainActor
public final class AddAccountModel {
  private let api: any NettAPI
  public var form: AddAccountForm
  /// The banks and wallets the picker offers, and whether they could be read.
  public let list: InstitutionList
  public private(set) var isSaving = false

  public init(api: any NettAPI, kind: AddAccountForm.Kind = .bank) {
    self.api = api
    list = InstitutionList(api: api)
    form = AddAccountForm(kind: kind)
  }

  public var institutions: [InstitutionView] { list.institutions }
  public var isLoading: Bool { list.isLoading }
  public var loadError: APIError? { list.loadError }

  /// Reads the banks and wallets (again, after a failure: the picker's Try again).
  public func load() async {
    await list.load()
  }

  /// The institutions the picker offers for the form's kind, in list order.
  public var options: [InstitutionView] {
    list.options(form.kind.institutionKind)
  }

  /// The chosen institution, if it is in the list.
  public var chosen: InstitutionView? {
    list.institution(code: form.bankCode)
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
