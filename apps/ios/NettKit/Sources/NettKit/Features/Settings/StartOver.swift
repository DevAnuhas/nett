import Foundation
import Observation

/// Settings → Start over, natively (owner, D9): the web's Start over section
/// (`apps/web/src/components/settings/start-over-*.tsx`) over `GET /v1/workspace` and
/// `POST /v1/workspace/reset`.
///
/// The screen lists what is deleted and kept in the server's words, offers the first day Nett
/// counts afterwards (the first of this month until changed), and asks for the typed phrase in a
/// confirmation that states the consequence. Nothing is sent until the phrase matches and the
/// outcome-named button is tapped; the server checks the phrase again.
@MainActor
@Observable
public final class StartOverModel {
  /// The web's confirm label: the outcome, never "Confirm".
  public static let confirmTitle = "Delete everything and start over"
  /// The web's question.
  public static let confirmQuestion = "Start over?"
  /// The web's line for the demo.
  public static let demoNote = "Not available in the demo."

  public private(set) var view: WorkspaceView?
  public private(set) var loadError: String?
  public private(set) var isLoading = false
  /// The first day Nett counts after the reset (set once loaded).
  public var selection: LocalDate?
  /// What the person typed in the confirmation.
  public var typed = ""
  public private(set) var isResetting = false
  /// Why the reset failed, in words (shown in the confirmation).
  public private(set) var resetError: String?
  /// Set once the server has reset the workspace.
  public private(set) var result: ResetWorkspaceResult?

  /// The owner's time zone: the picker shows days as the server counts them.
  public let timeZone: TimeZone
  private let api: any NettAPI

  public init(api: any NettAPI, timeZone: TimeZone) {
    self.api = api
    self.timeZone = timeZone
  }

  /// Reads what Start over would delete and keep. A reload keeps a day already picked.
  public func load() async {
    isLoading = true
    defer { isLoading = false }
    do {
      let fresh = try await api.workspace()
      view = fresh
      loadError = nil
      if selection == nil { selection = LocalDate(fresh.defaultTrackFrom) }
    } catch {
      if let message = APIError.userMessage(for: error) { loadError = message }
    }
  }

  /// Today in the owner's zone, as the server said: the latest day the picker offers.
  public var today: LocalDate? { view.flatMap { LocalDate($0.today) } }

  /// What to type ("start over").
  public var phrase: String { view?.phrase ?? "start over" }

  /// False in the demo, and until the lists are known.
  public var isAvailable: Bool { view.map { !$0.isDemo } ?? false }

  /// Every row the reset deletes, for the footnote under Deletes.
  public var deletedRows: Int { view?.deletes.reduce(0) { $0 + $1.rows } ?? 0 }

  /// "1,240 records in all." under Deletes; nil while there is nothing to delete.
  public var deletesFootnote: String? { Self.deletesFootnote(rows: deletedRows) }

  /// The footnote for `rows` deleted rows. Pure.
  public static func deletesFootnote(rows: Int) -> String? {
    guard rows > 0 else { return nil }
    let count = rows.formatted(.number.grouping(.automatic).locale(Locale(identifier: "en_US")))
    return "\(count) \(rows == 1 ? "record" : "records") in all."
  }

  /// "Type start over to confirm" (the web's label; the view sets the phrase in bold).
  public var phrasePrompt: String { "Type \(phrase) to confirm" }

  public var phraseMatches: Bool { TypedPhrase.matches(typed, phrase) }

  /// The day picked, up to today.
  private var pickedDay: LocalDate? {
    guard let selection, let today, selection <= today else { return nil }
    return selection
  }

  /// "Start over" opens the confirmation: once the lists are known, outside the demo, with a day.
  public var canAsk: Bool { isAvailable && pickedDay != nil && !isResetting }

  /// The confirmation's button works only once the phrase matches.
  public var canConfirm: Bool { canAsk && phraseMatches }

  /// The consequence, in plain words: the web's, plus the day Nett counts from afterwards.
  public var consequence: String {
    guard let day = pickedDay, let today else {
      return "Everything listed under Deletes goes, for good. Then you set Nett up again."
    }
    let from = DayText.shortDate(day.description, today: today)
    return "Everything listed under Deletes goes, for good. Then Nett counts from \(from) and you set it up again."
  }

  /// The confirmation was closed: what was typed and the last failure go with it.
  public func cancel() {
    guard !isResetting else { return }
    typed = ""
    resetError = nil
  }

  /// "Delete everything and start over". Returns the result once the server has reset.
  @discardableResult
  public func startOver() async -> ResetWorkspaceResult? {
    guard canConfirm, let day = pickedDay else { return nil }
    isResetting = true
    defer { isResetting = false }
    resetError = nil
    do {
      let done = try await api.resetWorkspace(ResetWorkspaceInput(trackFrom: day.description, confirmation: typed))
      result = done
      return done
    } catch {
      resetError = Self.message(for: error)
      return nil
    }
  }

  /// The server's words, except for the reset limit (3 an hour), which gets its own: a 429 carries
  /// only when to try again. The per-minute request limit asks for at most 60 s, the reset limit
  /// for up to an hour, so a longer wait is the reset limit.
  static func message(for error: any Error) -> String? {
    if case .rateLimited(let retryAfter?)? = error as? APIError, retryAfter > 60 {
      let minutes = (retryAfter + 59) / 60
      return "You can start over 3 times an hour. Try again in \(minutes) \(minutes == 1 ? "minute" : "minutes")."
    }
    return APIError.userMessage(for: error)
  }
}
