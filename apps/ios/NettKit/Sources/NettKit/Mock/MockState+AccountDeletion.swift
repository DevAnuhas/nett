import Foundation

// Delete account, as the server answers it (packages/app-api/src/account.ts over
// accountDeletion.deleteAccount): the web's list, the typed phrase with the web's rule, the demo
// refused, then every way in but the session switched off before the outcome.

extension MockState {
  /// What to type to confirm (`DELETE_ACCOUNT_PHRASE`).
  static let deleteAccountPhrase = "delete my account"

  /// `GET /v1/account/deletion`: every line Start over has, deleted and kept alike, in the
  /// server's order (`accountDeletion.accountDeletionList`).
  func accountDeletion() -> AccountDeletionView {
    AccountDeletionView(
      deletes: Self.startOverDeletes + Self.startOverKeeps, phrase: Self.deleteAccountPhrase, isDemo: profile.isDemo)
  }

  /// `POST /v1/account/delete`. The refusals change nothing; past them, phones, agent tokens,
  /// connected apps and push tokens are switched off whatever the outcome (the server's first
  /// step), then the scripted outcome applies (else the account goes). Once it has gone, every
  /// call is refused as the server refuses an ended session (`MockNettAPI`).
  mutating func deleteAccount(_ input: DeleteAccountInput) throws(APIError) -> DeleteAccountAnswer {
    guard TypedPhrase.matches(input.confirmation, Self.deleteAccountPhrase) else {
      throw .invalidInput("Type \(Self.deleteAccountPhrase) to confirm.")
    }
    guard !profile.isDemo else { throw .permissionDenied("The demo workspace cannot be deleted") }
    for index in devices.indices where devices[index].revokedAt == nil { devices[index].revokedAt = now }
    for index in tokens.indices where tokens[index].revokedAt == nil { tokens[index].revokedAt = now }
    for index in grants.indices where grants[index].revokedAt == nil { grants[index].revokedAt = now }
    pushTokens = []
    let answer: DeleteAccountAnswer = deletionScript.isEmpty ? .deleted(filesLeft: false) : deletionScript.removeFirst()
    if case .deleted = answer { isAccountDeleted = true }
    return answer
  }
}
