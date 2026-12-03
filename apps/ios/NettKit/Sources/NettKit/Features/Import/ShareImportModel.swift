import Foundation
import Observation
import UniformTypeIdentifiers

/// The share extension's flow (docs/ios/ARCHITECTURE.md §7): signed out → "Open nett and sign in
/// first"; otherwise the shared file's name and "Import statement", then the same result words as
/// the app (`StatementImportModel`), and "Open in nett" (a pending route + the deep link).
@MainActor
@Observable
public final class ShareImportModel {
  public enum Phase: Equatable, Sendable {
    case checking
    case signedOut
    /// The file is in `statement` (or `statement.fileError` says why it is not).
    case ready
  }

  public static let signedOutTitle = "Open nett and sign in first"
  public static let signedOutText = "The share sheet uses the account you're signed in to in nett. Sign in there, then share the statement again."
  public static let openInNettLabel = "Open in nett"
  /// Shown when iOS kept the share sheet open after "Open in nett" (the pending route expires after
  /// `PendingRoute.expiresAfter`, 10 minutes).
  public static let handedOffText = "Open nett in the next few minutes and it starts on this import."

  public private(set) var phase: Phase = .checking
  public let statement: StatementImportModel
  /// After "Open in nett" when iOS did not open the app: it opens on this import if opened within
  /// `PendingRoute.expiresAfter`.
  public private(set) var handedOff = false

  private let authState: @Sendable () async -> AuthState
  private let appGroupURL: URL?
  private let urlScheme: String
  private let now: @Sendable () -> Date

  public init(
    api: any NettAPI, authState: @escaping @Sendable () async -> AuthState, appGroupURL: URL?, urlScheme: String,
    now: @escaping @Sendable () -> Date = { Date() }
  ) {
    statement = StatementImportModel(api: api, now: now)
    self.authState = authState
    self.appGroupURL = appGroupURL
    self.urlScheme = urlScheme
    self.now = now
  }

  /// Checks the session, then reads the shared file. Nothing is uploaded.
  public func start(loadFile: () async -> Result<StatementFile, StatementFileError>) async {
    phase = .checking
    guard case .signedIn = await authState() else {
      phase = .signedOut
      return
    }
    switch await loadFile() {
    case .success(let file): statement.choose(name: file.name, data: file.data)
    case .failure(let error): statement.chooseFailed(error)
    }
    phase = .ready
    await statement.loadOptions()
  }

  /// Writes the pending route for the import shown and returns the deep link to open; nil when
  /// there is no import to open.
  public func openInNett() -> URL? {
    guard let id = statement.resultImportId else { return nil }
    if let appGroupURL { try? ImportHandoff.writePendingRoute(importId: id, directory: appGroupURL, now: now()) }
    handedOff = true
    return ImportHandoff.deepLink(importId: id, scheme: urlScheme)
  }

  // MARK: - Reading the shared item

  /// The first attachment that is a statement type, read in full (its file URL only lives inside
  /// the provider's callback, which runs off the main thread). Errors are the web's words for files
  /// that are not statements. Main-actor bound: item providers are not `Sendable`.
  public static func loadStatement(from providers: [NSItemProvider]) async -> Result<StatementFile, StatementFileError> {
    for provider in providers {
      guard
        let identifier = StatementFile.typeIdentifiers.first(where: { provider.hasItemConformingToTypeIdentifier($0) })
      else { continue }
      let suggested = provider.suggestedName
      return await withCheckedContinuation { continuation in
        _ = provider.loadFileRepresentation(forTypeIdentifier: identifier) { url, _ in
          guard let url else {
            continuation.resume(returning: .failure(.unreadable))
            return
          }
          continuation.resume(returning: Result { () throws(StatementFileError) in
            try readShared(url, suggestedName: suggested, typeIdentifier: identifier)
          })
        }
      }
    }
    return .failure(.notAStatement(extension: ""))
  }

  /// The shared copy's name can be a temporary one: prefer the sender's name, with the type's
  /// extension when it has none.
  nonisolated static func readShared(_ url: URL, suggestedName: String?, typeIdentifier: String) throws(StatementFileError) -> StatementFile {
    let fallbackExtension = UTType(typeIdentifier)?.preferredFilenameExtension ?? ""
    var name = suggestedName?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    if name.isEmpty { name = url.lastPathComponent }
    if StatementFile.extensionOf(name).isEmpty, !fallbackExtension.isEmpty { name += ".\(fallbackExtension)" }
    if let size = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize, size > StatementFile.maxBytes {
      throw .tooLarge
    }
    guard let data = try? Data(contentsOf: url) else { throw .unreadable }
    return try StatementFile(name: name, data: data)
  }
}
