import Foundation

/// A statement file picked in the app, opened in nett from Files or Mail, or shared to the share
/// extension, checked before upload like the web's `lib/import/statement-file.ts` (the server
/// checks everything again).
public struct StatementFile: Equatable, Sendable {
  /// What nett reads: bank CSV / Excel exports, and plain-text exports (docs/ios/ARCHITECTURE.md §7).
  public static let extensions = ["csv", "xlsx", "xls", "txt"]
  /// The uniform type identifiers for `.fileImporter`, the share extension and document types.
  public static let typeIdentifiers = [
    "public.comma-separated-values-text", "org.openxmlformats.spreadsheetml.sheet", "com.microsoft.excel.xls",
    "public.plain-text",
  ]
  public static let maxBytes = StatementUpload.maxFileBytes

  public var name: String
  public var data: Data

  /// Checks `name` and `data`; throws the reason in words when it is not a statement export.
  public init(name: String, data: Data) throws(StatementFileError) {
    let fileExtension = Self.extensionOf(name)
    guard Self.extensions.contains(fileExtension) else { throw .notAStatement(extension: fileExtension) }
    guard !data.isEmpty else { throw .empty }
    guard data.count <= Self.maxBytes else { throw .tooLarge }
    self.name = name
    self.data = data
  }

  /// Reads a file URL (security-scoped when it comes from the document picker). The size is
  /// checked before the bytes are read.
  public static func read(_ url: URL) throws(StatementFileError) -> StatementFile {
    let scoped = url.startAccessingSecurityScopedResource()
    defer { if scoped { url.stopAccessingSecurityScopedResource() } }
    let name = url.lastPathComponent
    let fileExtension = extensionOf(name)
    guard extensions.contains(fileExtension) else { throw .notAStatement(extension: fileExtension) }
    if let size = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize, size > maxBytes { throw .tooLarge }
    let data: Data
    do {
      // Copied, not mapped: the bytes must outlive the security-scoped access and the Inbox copy.
      data = try Data(contentsOf: url)
    } catch {
      throw .unreadable
    }
    return try StatementFile(name: name, data: data)
  }

  /// "csv" for "Nov.CSV"; "" for no extension or a dotfile.
  public static func extensionOf(_ name: String) -> String {
    guard let dot = name.lastIndex(of: "."), dot != name.startIndex else { return "" }
    return String(name[name.index(after: dot)...]).lowercased()
  }

  /// The MIME type sent with the upload (the server guesses from the name when absent).
  public var mimeType: String {
    switch Self.extensionOf(name) {
    case "csv": "text/csv"
    case "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    case "xls": "application/vnd.ms-excel"
    case "txt": "text/plain"
    default: "application/octet-stream"
    }
  }

  /// "820 bytes", "14 KB", "1.2 MB" (as the web's progress line).
  public var sizeText: String { Self.sizeText(data.count) }

  static func sizeText(_ bytes: Int) -> String {
    if bytes < 1_024 { return "\(bytes) bytes" }
    if bytes < 1_024 * 1_024 { return "\((bytes + 512) / 1_024) KB" }
    let tenths = (bytes * 10 + 1_024 * 1_024 / 2) / (1_024 * 1_024)
    return "\(tenths / 10).\(tenths % 10) MB"
  }

  public func upload(accountId: String?) -> StatementUpload {
    StatementUpload(fileName: name, data: data, mimeType: mimeType, accountId: accountId)
  }

  /// A copy iOS made in the app's `Documents/Inbox` when a file was opened in nett: remove it once
  /// read (statements should not pile up on the phone). Files elsewhere are never touched.
  public static func removeInboxCopy(_ url: URL, documents: URL?) {
    guard let documents, url.isFileURL else { return }
    let inbox = documents.appendingPathComponent("Inbox", isDirectory: true).standardizedFileURL.path + "/"
    guard url.standardizedFileURL.path.hasPrefix(inbox) else { return }
    try? FileManager.default.removeItem(at: url)
  }
}

/// Why a file is not imported, in the web's words.
public enum StatementFileError: Error, Equatable, Sendable {
  case notAStatement(extension: String)
  case empty
  case tooLarge
  case unreadable

  public static let title = "Not a statement export"

  public var message: String {
    switch self {
    case .notAStatement(let ext):
      "\(ext.isEmpty ? "This file" : "A .\(ext) file") is not a statement export. Use the CSV or XLSX your bank lets you download."
    case .empty: "This file is empty. Download the statement again and retry."
    case .tooLarge: "This file is larger than 5 MB. Export one month or one account at a time."
    case .unreadable: "nett couldn't open this file. Save it to Files, then pick it again."
    }
  }
}
