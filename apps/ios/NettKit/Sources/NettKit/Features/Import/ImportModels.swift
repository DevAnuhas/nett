import Foundation
import Observation

/// Uploads one statement file and holds its result: the app's Import-a-statement sheet (picked or
/// opened in nett) and the share extension both run on it.
///
/// - Nothing uploads until `importStatement()` (the "Import statement" button).
/// - The same file again comes back as `duplicate_file`; the result shown is then the earlier
///   import, with a banner saying so (as the web does).
/// - The server does all the work in one request, so progress is a stage, not a percentage.
@MainActor
@Observable
public final class StatementImportModel {
  public static let primaryLabel = "Import statement"
  /// What the progress line says while the server reconciles (the web's words).
  public static let workingText = "Checking that every row adds up, then matching it against your SMS estimates."

  public private(set) var file: StatementFile?
  public private(set) var fileError: StatementFileError?
  public private(set) var isImporting = false
  public var importError: String?
  public private(set) var result: ImportResult?
  public private(set) var presentation: ImportResultPresentation?
  /// Statement places (bank accounts and cards) to name when the file does not say which.
  public private(set) var accountOptions: [NamedRef] = []
  /// nil = let nett work it out from the file.
  public var accountHintId: String?
  public private(set) var timeZone: TimeZone

  private let api: any NettAPI
  private let now: @Sendable () -> Date

  /// `accountId`: Import statement from that account's screen, so the hint starts on it.
  public init(api: any NettAPI, accountId: String? = nil, now: @escaping @Sendable () -> Date = { Date() }) {
    self.api = api
    self.now = now
    accountHintId = accountId
    timeZone = .current
  }

  public var today: LocalDate { LocalDate(containing: now(), in: timeZone) }

  /// The id to open the result by: this import, or the earlier one a duplicate points at.
  public var resultImportId: String? { result.flatMap { $0.importId ?? $0.previousImportId } }

  public var canImport: Bool { file != nil && !isImporting && result == nil }

  /// The account hint's choices and the owner's time zone. Failure leaves the hint out.
  public func loadOptions() async {
    async let profile = try? api.me()
    if let accounts = try? await api.accounts() {
      accountOptions = accounts.accounts.filter { ($0.kind == .bank || $0.kind == .creditCard) && !$0.archived }
        .map { NamedRef(id: $0.id, name: $0.name) }
      // A preselected place that takes no statements (or is gone) is not offered: no hint.
      if let hint = accountHintId, !accountOptions.contains(where: { $0.id == hint }) { accountHintId = nil }
    }
    if let zone = await profile.flatMap({ TimeZone(identifier: $0.timeZone) }) { timeZone = zone }
  }

  // MARK: - Choosing

  /// A file from the picker or opened in nett.
  public func choose(_ url: URL) {
    accept { () throws(StatementFileError) in try StatementFile.read(url) }
  }

  /// A file's bytes (the share extension).
  public func choose(name: String, data: Data) {
    accept { () throws(StatementFileError) in try StatementFile(name: name, data: data) }
  }

  /// A file that could not be read at all.
  public func chooseFailed(_ error: StatementFileError) {
    accept { () throws(StatementFileError) in throw error }
  }

  private func accept(_ read: () throws(StatementFileError) -> StatementFile) {
    reset()
    do {
      file = try read()
    } catch {
      fileError = error
    }
  }

  /// Back to choosing ("Import another").
  public func reset() {
    file = nil
    fileError = nil
    result = nil
    presentation = nil
    importError = nil
  }

  // MARK: - Importing

  /// Uploads the file. True when there is a result to show (reconciled, held or failed alike).
  @discardableResult
  public func importStatement() async -> Bool {
    guard canImport, let file else { return false }
    isImporting = true
    importError = nil
    defer { isImporting = false }
    do {
      let uploaded = try await api.importStatement(file.upload(accountId: accountHintId))
      if uploaded.status == .duplicateFile, let previousId = uploaded.previousImportId,
        let previous = try? await api.importResult(id: previousId)
      {
        show(previous, duplicate: true)
      } else {
        show(uploaded, duplicate: false)
      }
      return true
    } catch {
      importError = MoneyFeatures.message(error)
      return false
    }
  }

  private func show(_ result: ImportResult, duplicate: Bool) {
    self.result = result
    presentation = ImportResultPresentation(result, today: today, duplicate: duplicate)
  }
}

/// The Import screen: recent imports and how far each statement place is verified (`imports`).
@MainActor
@Observable
public final class ImportHistoryModel {
  public enum Phase: Equatable, Sendable {
    case loading
    case loaded
    case failed(String)
  }

  public struct Row: Identifiable, Equatable, Sendable {
    public var id: String
    /// The import to open (a duplicate opens the earlier import).
    public var importId: String?
    public var account: String
    public var period: String?
    public var status: String
    public var tone: ImportResultPresentation.Tone
  }

  public struct AccountRow: Identifiable, Equatable, Sendable {
    public var id: String
    public var name: String
    public var chips: VerificationChips
  }

  public static let limit = 20
  public static let emptyText = "No statements imported yet. Your first one sets up the account."

  public private(set) var phase: Phase = .loading
  public private(set) var rows: [Row] = []
  public private(set) var accounts: [AccountRow] = []
  public private(set) var refreshError: String?
  public private(set) var timeZone: TimeZone

  private let api: any NettAPI
  private let now: @Sendable () -> Date

  public init(api: any NettAPI, now: @escaping @Sendable () -> Date = { Date() }) {
    self.api = api
    self.now = now
    timeZone = .current
  }

  public var today: LocalDate { LocalDate(containing: now(), in: timeZone) }

  public func load() async {
    async let profile = try? api.me()
    do {
      let status = try await api.imports(limit: Self.limit)
      if let zone = await profile.flatMap({ TimeZone(identifier: $0.timeZone) }) { timeZone = zone }
      apply(status)
      phase = .loaded
      refreshError = nil
    } catch {
      guard let message = MoneyFeatures.message(error) else { return }  // cancelled: nothing to say
      if phase == .loaded { refreshError = message } else { phase = .failed(message) }
    }
  }

  private func apply(_ status: ImportStatusView) {
    let today = today
    rows = status.imports.enumerated().map { index, result in
      Row(
        id: result.importId ?? "\(index)-\(result.previousImportId ?? "none")",
        importId: result.importId ?? result.previousImportId,
        account: result.account?.name ?? "Unknown account",
        period: TimelineText.period(start: result.periodStart, end: result.periodEnd, today: today),
        status: ImportResultPresentation.statusLabel(result.status),
        tone: Self.tone(result.status))
    }
    accounts = status.accounts.map { AccountRow(id: $0.id, name: $0.name, chips: VerificationChips($0, today: today)) }
  }

  static func tone(_ status: ImportStatus) -> ImportResultPresentation.Tone {
    switch status {
    case .reconciled, .duplicateFile: .reconciled
    case .failed: .failed
    case .held, .unknown: .held
    }
  }
}

/// One import's result by id (`/import/<id>` on the web; `ImportResultScreen(id:)`).
@MainActor
@Observable
public final class ImportResultModel {
  public enum Phase: Equatable, Sendable {
    case loading
    case loaded(ImportResultPresentation)
    case notFound
    case failed(String)
  }

  public static let notFoundTitle = "No import here"
  public static let notFoundText = "This import does not exist, or the link is out of date. Your ledger is untouched."

  public let id: String
  public private(set) var phase: Phase = .loading
  public private(set) var result: ImportResult?

  private let api: any NettAPI
  private let now: @Sendable () -> Date
  private let duplicate: Bool

  /// `preloaded` shows a result already in hand (just imported) without fetching it again.
  public init(
    id: String, api: any NettAPI, preloaded: ImportResult? = nil, duplicate: Bool = false,
    now: @escaping @Sendable () -> Date = { Date() }
  ) {
    self.id = id
    self.api = api
    self.now = now
    self.duplicate = duplicate
    if let preloaded {
      result = preloaded
      phase = .loaded(ImportResultPresentation(preloaded, today: LocalDate(containing: now(), in: .current), duplicate: duplicate))
    }
  }

  public func load() async {
    if case .loaded = phase, result != nil { return }
    phase = .loading
    async let profile = try? api.me()
    do {
      let result = try await api.importResult(id: id)
      let zone = await profile.flatMap { TimeZone(identifier: $0.timeZone) } ?? .current
      self.result = result
      phase = .loaded(ImportResultPresentation(result, today: LocalDate(containing: now(), in: zone), duplicate: duplicate))
    } catch APIError.notFound {
      phase = .notFound
    } catch {
      if let message = MoneyFeatures.message(error) { phase = .failed(message) }
    }
  }
}

/// Hands an import to the app from the share extension: `pending-route.json` in the App Group
/// (docs/ios/ARCHITECTURE.md §6: `{ route: "import/<id>", at }`, written through `PendingRoute`,
/// which the app reads once within `PendingRoute.expiresAfter`) and the `nett://open/import/<id>`
/// link (§10.1).
public enum ImportHandoff {
  public static func route(importId: String) -> String { "import/\(importId)" }

  /// `nett://open/import/<id>`, or nil when the scheme or id cannot make a URL.
  public static func deepLink(importId: String, scheme: String) -> URL? {
    var components = URLComponents()
    components.scheme = scheme
    components.host = "open"
    components.path = "/import/\(importId)"
    return components.url
  }

  /// Writes the pending route the app opens on its next launch or activation.
  public static func writePendingRoute(importId: String, directory: URL, now: Date) throws {
    try PendingRoute.save(route(importId: importId), directory: directory, now: now)
  }
}
