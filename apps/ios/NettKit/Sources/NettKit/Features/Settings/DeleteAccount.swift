import Foundation
import Observation

/// What Delete account says when it did not end with the account gone: a title, the sentences
/// under it, and whether trying again can help (its button then reads "Try again").
public struct DeleteAccountProblem: Equatable, Sendable {
  public var title: String
  public var message: String
  public var retryable: Bool

  public init(title: String, message: String, retryable: Bool) {
    self.title = title
    self.message = message
    self.retryable = retryable
  }
}

/// Settings → Delete account, natively (D-107): the web's Delete account section
/// (`apps/web/src/components/settings/delete-account-*.tsx`) over `GET /v1/account/deletion` and
/// `POST /v1/account/delete`.
///
/// The screen lists everything that goes, in the server's words, and asks for the typed phrase in a
/// confirmation that states the consequence. Nothing is sent until the phrase matches and the
/// outcome-named button is tapped; the server checks the phrase again. Every word is the web's
/// (`apps/web/src/lib/settings/delete-account.ts`, draft copy for the owner) except where the app
/// alone can lose an answer on the way back (`noAnswer`).
@MainActor
@Observable
public final class DeleteAccountModel {
  // MARK: Words

  /// The section's lead over the list (the web's).
  public static let heading = "Deletes everything Nett holds for you, for good"
  /// What else happens, and the gentler choice (the web's).
  public static let explanation =
    "Your phones stop forwarding SMS, agents and connected apps lose access, and you are signed out on every device. To keep your account and only clear your ledger, use Start over instead."
  /// The link to the privacy page's deletion section (the web's).
  public static let moreTitle = "What deleting your account means"
  /// The web's line for the demo.
  public static let demoNote = "Not available in the demo."
  /// The web's question.
  public static let confirmQuestion = "Delete your Nett account?"
  /// The web's consequence; "listed" where the web says "listed above" (the sheet covers the list).
  public static let consequence =
    "Everything listed is deleted for good, and you are signed out everywhere. This can’t be undone."
  /// The web's confirm label: the outcome, never "Confirm".
  public static let confirmTitle = "Delete my account for good"
  /// The confirm button once something went wrong that trying again can fix.
  public static let retryTitle = "Try again"

  /// A refusal before anything changed (the web's `NOTHING_DELETED`).
  static let nothingDeletedTitle = "Nothing was deleted"
  static let demoRefusal = DeleteAccountProblem(
    title: "Can’t delete this account", message: "The demo workspace can’t be deleted.", retryable: false)
  static let couldNotStart = DeleteAccountProblem(
    title: nothingDeletedTitle, message: "Nett couldn’t start deleting your account. Try again in a moment.",
    retryable: true)

  /// A deletion that stopped partway (the web's `stoppedError`).
  static func stopped(at step: DeleteAccountStop) -> DeleteAccountProblem {
    let message =
      switch step {
      case .files:
        "Your phones, agents and alerts are disconnected, and some of your files may already be gone. Your account and your ledger are still here. Try again to finish."
      case .account:
        "Your phones, agents and alerts are disconnected, and your files are deleted. Your account and your ledger are still here. Try again to finish."
      }
    return DeleteAccountProblem(title: "Your account isn’t deleted yet", message: message, retryable: true)
  }

  /// Auth's answer was lost on the server (the web's `UNCONFIRMED_ERROR`).
  static let unconfirmed = DeleteAccountProblem(
    title: "Nett couldn’t confirm your account is deleted",
    message:
      "Your phones, agents and alerts are disconnected, and your files are deleted. Nett asked for your account to be deleted but couldn’t confirm it went through. Try again: if it did, you’ll be signed out.",
    retryable: true)

  /// The app's own case, which the web cannot have: the request went out and no answer came back
  /// (no connection, a timeout, a gateway error, a server error, an answer this build cannot
  /// read). The deletion may not have started, or may have gone partway or all the way. Draft
  /// copy, not the web's.
  static let noAnswer = DeleteAccountProblem(
    title: "Nett didn’t get an answer",
    message:
      "Your account may not be deleted, or only partly. Check your connection and try again: trying again finishes the job, and if your account is already gone, you’ll be signed out.",
    retryable: true)

  /// The privacy page's deletion section on the web (`/privacy#deletion`): what deleting means,
  /// and what is left and for how long.
  public nonisolated static func privacyURL(webURL: URL) -> URL {
    var components = URLComponents(url: webURL.appending(path: "privacy"), resolvingAgainstBaseURL: false)
    components?.fragment = "deletion"
    return components?.url ?? webURL.appending(path: "privacy")
  }

  // MARK: State

  public private(set) var view: AccountDeletionView?
  public private(set) var loadError: String?
  public private(set) var isLoading = false
  /// What the person typed in the confirmation.
  public var typed = ""
  public private(set) var isDeleting = false
  /// Why the last attempt did not end with the account gone (shown in the confirmation).
  public private(set) var problem: DeleteAccountProblem?
  /// Set once the server said the account is gone: whether a file may be left in storage.
  public private(set) var deletedWithFilesLeft: Bool?

  private let api: any NettAPI

  public init(api: any NettAPI) {
    self.api = api
  }

  /// Reads what deleting removes.
  public func load() async {
    isLoading = true
    defer { isLoading = false }
    do {
      view = try await api.accountDeletion()
      loadError = nil
    } catch {
      if let message = APIError.userMessage(for: error) { loadError = message }
    }
  }

  /// What to type ("delete my account").
  public var phrase: String { view?.phrase ?? "delete my account" }

  /// False in the demo, and until the list is known.
  public var isAvailable: Bool { view.map { !$0.isDemo } ?? false }

  /// "Type delete my account to confirm" (the web's label; the view sets the phrase in bold).
  public var phrasePrompt: String { "Type \(phrase) to confirm" }

  public var phraseMatches: Bool { TypedPhrase.matches(typed, phrase) }

  /// "Delete account" opens the confirmation: once the list is known, outside the demo.
  public var canAsk: Bool { isAvailable && !isDeleting && deletedWithFilesLeft == nil }

  /// The confirmation's button works only once the phrase matches.
  public var canConfirm: Bool { canAsk && phraseMatches }

  /// The confirmation's button: the outcome, or "Try again" once trying again is what helps.
  public var confirmLabel: String { problem?.retryable == true ? Self.retryTitle : Self.confirmTitle }

  /// The confirmation was closed: what was typed and the last problem go with it.
  public func cancel() {
    guard !isDeleting else { return }
    typed = ""
    problem = nil
  }

  /// "Delete my account for good" (or "Try again"). True once the server said the account is gone;
  /// `deletedWithFilesLeft` then says which "deleted" words apply.
  @discardableResult
  public func delete() async -> Bool {
    guard canConfirm else { return false }
    isDeleting = true
    defer { isDeleting = false }
    problem = nil
    do {
      switch try await api.deleteAccount(DeleteAccountInput(confirmation: typed)) {
      case .deleted(let filesLeft):
        deletedWithFilesLeft = filesLeft
        return true
      case .stopped(let step):
        problem = Self.stopped(at: step)
      case .unconfirmed:
        problem = Self.unconfirmed
      }
    } catch {
      problem = Self.problem(for: error)
    }
    return false
  }

  /// What a failed call means for the person. Every 4xx but 401 comes from the server's checks
  /// before the deletion starts, so nothing changed. A refused session (401) is the session guard's:
  /// it signs this phone out (after a deletion whose answer was lost, that is the account having
  /// gone, as the web's "if it did, you'll be signed out" says), so nothing is shown here; nor for a
  /// cancelled call. Anything else may have come after the deletion began: `noAnswer`.
  static func problem(for error: any Error) -> DeleteAccountProblem? {
    if error is CancellationError { return nil }
    if let urlError = error as? URLError, urlError.code == .cancelled { return nil }
    guard let apiError = error as? APIError else { return noAnswer }
    switch apiError {
    case .unauthorized:
      return nil
    case .invalidInput, .rateLimited:
      return DeleteAccountProblem(
        title: nothingDeletedTitle, message: apiError.userMessage, retryable: apiError.isRetryable)
    case .permissionDenied:
      return demoRefusal
    case .notFound, .conflict, .unsupported, .payloadTooLarge:
      return couldNotStart
    case .server, .serviceUnavailable, .offline, .decoding:
      return noAnswer
    }
  }
}
