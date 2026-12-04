import Foundation
import Testing
@testable import NettKit

@Suite("Import: checking a statement file before upload")
struct StatementFileTests {
  private let csv = Data("Date,Description,Amount\n2026-11-30,SAMPLE BAKERY,-650.00\n".utf8)

  private func temporaryDirectory() throws -> URL {
    let url = FileManager.default.temporaryDirectory.appendingPathComponent("nett-statement-\(UUID().uuidString)", isDirectory: true)
    try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
    return url
  }

  @Test("CSV, Excel and plain-text exports are accepted, whatever the case of the extension")
  func accepted() throws {
    for name in ["nov.csv", "NOV.CSV", "statement.xlsx", "old.XLS", "export.txt"] {
      #expect(try StatementFile(name: name, data: csv).name == name)
    }
  }

  @Test("other files are refused in the web's words")
  func refused() {
    #expect(throws: StatementFileError.notAStatement(extension: "pdf")) { try StatementFile(name: "nov.pdf", data: csv) }
    #expect(throws: StatementFileError.notAStatement(extension: "")) { try StatementFile(name: "statement", data: csv) }
    #expect(throws: StatementFileError.notAStatement(extension: "")) { try StatementFile(name: ".csv", data: csv) }
    #expect(
      StatementFileError.notAStatement(extension: "pdf").message
        == "A .pdf file is not a statement export. Use the CSV or XLSX your bank lets you download.")
    #expect(
      StatementFileError.notAStatement(extension: "").message
        == "This file is not a statement export. Use the CSV or XLSX your bank lets you download.")
    #expect(StatementFileError.title == "Not a statement export")
  }

  @Test("empty and oversized files are refused before upload")
  func size() {
    #expect(throws: StatementFileError.empty) { try StatementFile(name: "nov.csv", data: Data()) }
    let big = Data(count: StatementUpload.maxFileBytes + 1)
    #expect(throws: StatementFileError.tooLarge) { try StatementFile(name: "nov.csv", data: big) }
    #expect(throws: Never.self) { try StatementFile(name: "nov.csv", data: Data(count: StatementUpload.maxFileBytes)) }
    #expect(StatementFileError.empty.message == "This file is empty. Download the statement again and retry.")
    #expect(StatementFileError.tooLarge.message == "This file is larger than 5 MB. Export one month or one account at a time.")
  }

  @Test("extensions are read like the web: after the last dot, none for dotfiles")
  func extensions() {
    #expect(StatementFile.extensionOf("a.b.CSV") == "csv")
    #expect(StatementFile.extensionOf("noext") == "")
    #expect(StatementFile.extensionOf(".hidden") == "")
    #expect(StatementFile.extensionOf("trailing.") == "")
  }

  @Test("the upload names the file, its type and the account hint")
  func upload() throws {
    let file = try StatementFile(name: "nov.xlsx", data: csv)
    let upload = file.upload(accountId: "a1")
    #expect(upload.fileName == "nov.xlsx" && upload.accountId == "a1")
    #expect(upload.mimeType == "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
    #expect(Data(base64Encoded: upload.contentBase64) == csv)
    #expect(try StatementFile(name: "a.csv", data: csv).mimeType == "text/csv")
    #expect(try StatementFile(name: "a.xls", data: csv).mimeType == "application/vnd.ms-excel")
    #expect(try StatementFile(name: "a.txt", data: csv).mimeType == "text/plain")
  }

  @Test("sizes read like the web's progress line")
  func sizes() {
    #expect(StatementFile.sizeText(820) == "820 bytes")
    #expect(StatementFile.sizeText(14 * 1_024) == "14 KB")
    #expect(StatementFile.sizeText(1_258_291) == "1.2 MB")
    #expect(StatementFile.sizeText(5 * 1_024 * 1_024) == "5.0 MB")
  }

  @Test("a file on disk is read, and refused when it is not a statement")
  func readFromDisk() throws {
    let directory = try temporaryDirectory()
    defer { try? FileManager.default.removeItem(at: directory) }
    let good = directory.appendingPathComponent("combank-nov.csv")
    try csv.write(to: good)
    let file = try StatementFile.read(good)
    #expect(file.name == "combank-nov.csv" && file.data == csv)
    let pdf = directory.appendingPathComponent("nov.pdf")
    try csv.write(to: pdf)
    #expect(throws: StatementFileError.notAStatement(extension: "pdf")) { try StatementFile.read(pdf) }
    #expect(throws: StatementFileError.unreadable) { try StatementFile.read(directory.appendingPathComponent("missing.csv")) }
  }

  @Test("an oversized file on disk is refused without reading it")
  func oversizedOnDisk() throws {
    let directory = try temporaryDirectory()
    defer { try? FileManager.default.removeItem(at: directory) }
    let big = directory.appendingPathComponent("big.csv")
    try Data(count: StatementUpload.maxFileBytes + 10).write(to: big)
    #expect(throws: StatementFileError.tooLarge) { try StatementFile.read(big) }
  }

  @Test("the Inbox copy of a file opened in Nett is removed; anything else is left alone")
  func inboxCopy() throws {
    let documents = try temporaryDirectory()
    defer { try? FileManager.default.removeItem(at: documents) }
    let inbox = documents.appendingPathComponent("Inbox", isDirectory: true)
    try FileManager.default.createDirectory(at: inbox, withIntermediateDirectories: true)
    let copy = inbox.appendingPathComponent("nov.csv")
    let elsewhere = documents.appendingPathComponent("keep.csv")
    let lookalike = documents.appendingPathComponent("Inboxes", isDirectory: true)
    try FileManager.default.createDirectory(at: lookalike, withIntermediateDirectories: true)
    let lookalikeFile = lookalike.appendingPathComponent("keep.csv")
    for url in [copy, elsewhere, lookalikeFile] { try csv.write(to: url) }
    StatementFile.removeInboxCopy(elsewhere, documents: documents)
    StatementFile.removeInboxCopy(lookalikeFile, documents: documents)
    StatementFile.removeInboxCopy(copy, documents: nil)
    #expect(FileManager.default.fileExists(atPath: copy.path))
    StatementFile.removeInboxCopy(copy, documents: documents)
    #expect(!FileManager.default.fileExists(atPath: copy.path))
    #expect(FileManager.default.fileExists(atPath: elsewhere.path))
    #expect(FileManager.default.fileExists(atPath: lookalikeFile.path))
  }

  @Test("the accepted types match the share extension's activation rule")
  func typeIdentifiers() throws {
    let plist = URL(filePath: #filePath)
      .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
      .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
      .appendingPathComponent("Config/NettShare-Info.plist")
    let text = try String(contentsOf: plist, encoding: .utf8)
    for identifier in StatementFile.typeIdentifiers {
      #expect(text.contains("UTI-CONFORMS-TO \"\(identifier)\""), "\(identifier)")
    }
  }
}
