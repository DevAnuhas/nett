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

/// How a deletion ended for this iPhone, once it did.
public enum DeleteAccountEnd: Equatable, Sendable {
  /// The server said the account is gone; `filesLeft`: a file may be left in storage.
  case deleted(filesLeft: Bool)
  /// The deletion was refused for an ended session (401): after an answer lost on its way back,
  /// that is the account having gone with every session. Probably deleted, not known: the gate
  /// signs out locally and says so.
  case signedOut
}

/// Settings → Delete account, natively (D-107): the web's Delete account section
/// (`apps/web/src/components/settings/delete-account-*.tsx`) over `GET /v1/account/deletion` and
/// `POST /v1/account/delete`.
///
/// The screen lists everything that goes, in the server's words, and asks for the typed phrase in a
/// confirmation that states the consequence. Nothing is sent until the phrase matches and the
/// outcome-named button is tapped; the server checks the phrase again. A deletion that did not
/// finish shows the server's words for it as they come (account-deletion-words.ts, the web's). The
/// app keeps only what the server cannot send: the refusals' headings over the server's message,
/// and the case where it could not tell what happened (`couldNotConfirm`). Draft copy for the owner throughout.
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

  /// The headings over a refusal before anything changed (the web's `NOTHING_DELETED` titles); the
  /// sentences under them are the server's error message.
  static let nothingDeletedTitle = "Nothing was deleted"
  static let demoTitle = "Can’t delete this account"
  /// A refusal the server has no words for here: a 4xx from a server without this route (the web's
  /// `NOTHING_DELETED.unexpected`).
  static let couldNotStart = DeleteAccountProblem(
    title: nothingDeletedTitle, message: "Nett couldn’t start deleting your account. Try again in a moment.",
    retryable: true)

  /// The app's own case, which the web cannot have: the request went out and nothing readable came
  /// back (`DeleteAccountUnconfirmed`: a 5xx, the platform cutting the worker, no connection, a
  /// timeout, an answer this build cannot read). The deletion may not have started, or may have
  /// gone partway or all the way. Never "your data is safe". Draft copy, not the web's.
  static let couldNotConfirm = DeleteAccountProblem(
    title: "Nett couldn’t confirm what happened",
    message:
      "Your account may not be deleted, or only partly. Try again to finish: trying again is safe, and if your account is already gone, you’ll be signed out.",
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
  /// Set once the deletion ended for this iPhone: gone, or probably gone (`DeleteAccountEnd`).
  public private(set) var end: DeleteAccountEnd?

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
  public var canAsk: Bool { isAvailable && !isDeleting && end == nil }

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

  /// "Delete my account for good" (or "Try again"). Returns how the deletion ended for this iPhone,
  /// or nil while it has not (a refusal, a stop, no answer: `problem` says which).
  @discardableResult
  public func delete() async -> DeleteAccountEnd? {
    guard canConfirm else { return nil }
    isDeleting = true
    defer { isDeleting = false }
    problem = nil
    do {
      switch try await api.deleteAccount(DeleteAccountInput(confirmation: typed)) {
      case .deleted(let filesLeft):
        end = .deleted(filesLeft: filesLeft)
      case .stopped(_, let words), .unconfirmed(let words):
        problem = DeleteAccountProblem(title: words.title, message: words.message, retryable: true)
      }
    } catch APIError.unauthorized {
      // The session ended: after an answer lost on its way back, with the account (the retry never
      // reaches the deletion). Not the usual "session ended": the gate says what it probably means.
      end = .signedOut
    } catch {
      problem = Self.problem(for: error)
    }
    return end
  }

  /// What a failed call means for the person. Every 4xx but 401 comes from the server's checks
  /// before the deletion starts, so nothing changed: a heading over the server's own sentences. A
  /// refused session (401) is not a problem but an end (`delete()`), and a cancelled call shows
  /// nothing. Anything else may have come after the deletion began: `couldNotConfirm`.
  static func problem(for error: any Error) -> DeleteAccountProblem? {
    if error is CancellationError { return nil }
    if let urlError = error as? URLError, urlError.code == .cancelled { return nil }
    if error is DeleteAccountUnconfirmed { return couldNotConfirm }
    guard let apiError = error as? APIError else { return couldNotConfirm }
    switch apiError {
    case .unauthorized:
      return nil
    case .invalidInput, .rateLimited:
      return DeleteAccountProblem(
        title: nothingDeletedTitle, message: apiError.userMessage, retryable: apiError.isRetryable)
    case .permissionDenied:
      return DeleteAccountProblem(title: demoTitle, message: apiError.userMessage, retryable: false)
    case .conflict:
      // Switched off (no secret key on the server): its words say so and that nothing was deleted.
      return DeleteAccountProblem(title: nothingDeletedTitle, message: apiError.userMessage, retryable: false)
    case .notFound, .unsupported, .payloadTooLarge:
      return couldNotStart
    case .server, .serviceUnavailable, .offline, .decoding:
      // LiveNettAPI already throws DeleteAccountUnconfirmed for these; another client may not.
      return couldNotConfirm
    }
  }
}
