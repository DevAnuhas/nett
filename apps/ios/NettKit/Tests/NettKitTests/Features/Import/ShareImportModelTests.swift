import Foundation
import Testing
@testable import NettKit

@MainActor
@Suite("Import: the share extension's flow")
struct ShareImportModelTests {
  private let csv = Data("Date,Description,Amount\n2026-11-30,SAMPLE BAKERY,-650.00\n".utf8)

  private func directory() throws -> URL {
    let url = FileManager.default.temporaryDirectory.appendingPathComponent("nett-share-\(UUID().uuidString)", isDirectory: true)
    try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
    return url
  }

  private func model(_ api: MockNettAPI, signedIn: Bool, group: URL? = nil) -> ShareImportModel {
    ShareImportModel(
      api: api,
      authState: { signedIn ? .signedIn(userId: "u1", email: nil) : .signedOut },
      appGroupURL: group, urlScheme: "nett", now: { SampleData.now })
  }

  @Test("signed out: it says to sign in in nett, reads no file and calls nothing")
  func signedOut() async {
    let api = MockNettAPI()
    let model = model(api, signedIn: false)
    await model.start { Issue.record("read the file while signed out"); return .failure(.empty) }
    #expect(model.phase == .signedOut)
    #expect(ShareImportModel.signedOutTitle == "Open nett and sign in first")
    #expect(await api.calls.isEmpty)
  }

  @Test("signed in: the file is ready to import, and nothing is uploaded until asked")
  func ready() async throws {
    let api = MockNettAPI()
    let model = model(api, signedIn: true)
    let file = try StatementFile(name: "combank-nov.csv", data: csv)
    await model.start { .success(file) }
    #expect(model.phase == .ready)
    #expect(model.statement.file == file && model.statement.canImport)
    #expect(await !api.calls.contains("importStatement"))
  }

  @Test("a shared file that is not a statement says why")
  func notAStatement() async {
    let model = model(MockNettAPI(), signedIn: true)
    await model.start { .failure(.notAStatement(extension: "pdf")) }
    #expect(model.phase == .ready && model.statement.fileError == .notAStatement(extension: "pdf"))
    #expect(!model.statement.canImport)
  }

  @Test("open in nett writes the pending route and gives the deep link")
  func openInNett() async throws {
    let group = try directory()
    defer { try? FileManager.default.removeItem(at: group) }
    let model = model(MockNettAPI(), signedIn: true, group: group)
    #expect(model.openInNett() == nil)
    await model.start { [csv] in Result { () throws(StatementFileError) in try StatementFile(name: "nov.csv", data: csv) } }
    #expect(await model.statement.importStatement())
    let id = try #require(model.statement.resultImportId)
    let url = try #require(model.openInNett())
    #expect(url.absoluteString == "nett://open/import/\(id)")
    #expect(model.handedOff)
    let stored = SharedFileStore<ImportHandoff.PendingRoute>(directory: group, fileName: SharedFileName.pendingRoute).read()
    #expect(stored?.route == "import/\(id)")
  }

  @Test("without the App Group the deep link still comes back")
  func noAppGroup() async throws {
    let model = model(MockNettAPI(), signedIn: true, group: nil)
    await model.start { [csv] in Result { () throws(StatementFileError) in try StatementFile(name: "nov.csv", data: csv) } }
    _ = await model.statement.importStatement()
    #expect(model.openInNett() != nil)
  }

  // MARK: Reading the shared item

  @Test("a shared CSV file is read with its own name")
  func sharedFile() async throws {
    let folder = try directory()
    defer { try? FileManager.default.removeItem(at: folder) }
    let url = folder.appendingPathComponent("combank-nov.csv")
    try csv.write(to: url)
    let provider = try #require(NSItemProvider(contentsOf: url))
    let result = await ShareImportModel.loadStatement(from: [provider])
    let file = try result.get()
    #expect(file.data == csv)
    #expect(StatementFile.extensionOf(file.name) == "csv")
  }

  @Test("shared bytes without a file name get the type's extension")
  func sharedBytes() async throws {
    let provider = NSItemProvider(item: csv as NSData, typeIdentifier: "public.comma-separated-values-text")
    provider.suggestedName = "Statement November"
    let file = try await ShareImportModel.loadStatement(from: [provider]).get()
    #expect(file.name == "Statement November.csv")
  }

  @Test("an attachment that is not a statement type is refused")
  func notAStatementType() async {
    let provider = NSItemProvider(item: Data("%PDF".utf8) as NSData, typeIdentifier: "com.adobe.pdf")
    #expect(await ShareImportModel.loadStatement(from: [provider]) == .failure(.notAStatement(extension: "")))
    #expect(await ShareImportModel.loadStatement(from: []) == .failure(.notAStatement(extension: "")))
  }

  @Test("an empty shared file says it is empty")
  func emptyShared() async {
    let provider = NSItemProvider(item: Data() as NSData, typeIdentifier: "public.comma-separated-values-text")
    provider.suggestedName = "nov.csv"
    #expect(await ShareImportModel.loadStatement(from: [provider]) == .failure(.empty))
  }
}
