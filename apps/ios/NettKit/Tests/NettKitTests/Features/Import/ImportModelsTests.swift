import Foundation
import Testing
@testable import NettKit

@MainActor
@Suite("Import: uploading a statement, the history and one result")
struct ImportModelsTests {
  private let csv = Data("Date,Description,Amount\n2026-11-30,SAMPLE BAKERY,-650.00\n".utf8)

  private func model(_ api: MockNettAPI) -> StatementImportModel {
    StatementImportModel(api: api, now: { SampleData.now })
  }

  @Test("nothing uploads until asked; the hint offers bank accounts and cards")
  func nothingUntilAsked() async {
    let api = MockNettAPI()
    let model = model(api)
    await model.loadOptions()
    model.choose(name: "combank-nov.csv", data: csv)
    #expect(model.canImport)
    #expect(await !api.calls.contains("importStatement"))
    #expect(model.accountOptions.contains { $0.id == SampleData.Ids.comBank })
    #expect(!model.accountOptions.contains { $0.id == SampleData.Ids.cash })
    #expect(model.timeZone.identifier == "Asia/Colombo")
    #expect(StatementImportModel.primaryLabel == "Import statement")
  }

  @Test("a reconciled import shows to the cent, and the same file again shows the earlier import")
  func reconciledThenDuplicate() async throws {
    let api = MockNettAPI()
    let model = model(api)
    model.choose(name: "combank-nov.csv", data: csv)
    #expect(await model.importStatement())
    let first = try #require(model.result)
    #expect(first.status == .reconciled)
    #expect(model.presentation?.title == "Reconciled to the cent" && model.presentation?.isSuccess == true)
    #expect(model.resultImportId == first.importId)
    #expect(!model.canImport)
    #expect(await model.importStatement() == false)

    model.reset()
    model.choose(name: "combank-nov.csv", data: csv)
    #expect(await model.importStatement())
    #expect(model.result?.importId == first.importId)
    #expect(model.presentation?.banner == ImportResultPresentation.duplicateBanner)
    #expect(model.resultImportId == first.importId)
  }

  @Test("a held import shows why, with a warning")
  func held() async throws {
    let model = model(MockNettAPI())
    model.choose(name: "held-nov.csv", data: csv)
    #expect(await model.importStatement())
    #expect(model.result?.status == .held)
    #expect(model.presentation?.title == "Held: Rs 300.00 doesn’t add up")
    #expect(model.presentation?.isSuccess == false)
  }

  @Test("the account hint goes with the upload")
  func accountHint() async throws {
    let model = model(MockNettAPI())
    model.choose(name: "statement.csv", data: csv)
    model.accountHintId = SampleData.Ids.sampath
    #expect(await model.importStatement())
    #expect(model.result?.account?.id == SampleData.Ids.sampath)
  }

  @Test("a file that is not a statement never reaches the server")
  func badFile() async {
    let api = MockNettAPI()
    let model = model(api)
    model.choose(name: "nov.pdf", data: csv)
    #expect(model.fileError == .notAStatement(extension: "pdf") && model.file == nil && !model.canImport)
    #expect(await model.importStatement() == false)
    model.chooseFailed(.unreadable)
    #expect(model.fileError == .unreadable)
    #expect(await api.calls.isEmpty)
  }

  @Test("choosing again starts over")
  func chooseAgain() async {
    let model = model(MockNettAPI())
    model.choose(name: "nov.pdf", data: csv)
    model.choose(name: "nov.csv", data: csv)
    #expect(model.fileError == nil && model.file?.name == "nov.csv")
  }

  @Test("a failed upload says why and can be tried again")
  func uploadFails() async {
    let api = MockNettAPI()
    let model = model(api)
    model.choose(name: "nov.csv", data: csv)
    await api.failNext(with: .offline)
    #expect(await model.importStatement() == false)
    #expect(model.importError == APIError.offline.userMessage)
    #expect(model.canImport && !model.isImporting)
    #expect(await model.importStatement())
    #expect(model.importError == nil)
  }

  @Test("the history lists recent imports and how far each place is verified")
  func history() async throws {
    let api = MockNettAPI()
    let upload = StatementImportModel(api: api, now: { SampleData.now })
    upload.choose(name: "held-nov.csv", data: csv)
    _ = await upload.importStatement()
    let model = ImportHistoryModel(api: api, now: { SampleData.now })
    await model.load()
    #expect(model.phase == .loaded)
    let first = try #require(model.rows.first)
    #expect(first.status == "Held" && first.tone == .held && first.account == "ComBank debit")
    #expect(first.importId == upload.result?.importId)
    #expect(Set(model.rows.map(\.id)).count == model.rows.count)
    #expect(model.accounts.contains { $0.id == SampleData.Ids.comBank })
    #expect(await api.calls.contains("imports"))
  }

  @Test("a duplicate in the history opens the earlier import")
  func historyDuplicate() async throws {
    let api = MockNettAPI()
    let upload = StatementImportModel(api: api, now: { SampleData.now })
    upload.choose(name: "nov.csv", data: csv)
    _ = await upload.importStatement()
    upload.reset()
    upload.choose(name: "nov.csv", data: csv)
    _ = await upload.importStatement()
    let model = ImportHistoryModel(api: api, now: { SampleData.now })
    await model.load()
    // The mock's history holds stored imports only; a duplicate row (if listed) points at its original.
    for row in model.rows where row.status == "Already imported" {
      #expect(row.importId != nil)
    }
    #expect(ImportHistoryModel.tone(.duplicateFile) == .reconciled)
    #expect(ImportHistoryModel.tone(.failed) == .failed)
    #expect(ImportHistoryModel.tone(.unknown("x")) == .held)
  }

  @Test("a failed history load says why; a failed refresh keeps the list")
  func historyFails() async {
    let api = MockNettAPI()
    let model = ImportHistoryModel(api: api, now: { SampleData.now })
    await api.failNext(with: .offline)
    await api.failNext(with: .offline)
    await model.load()
    #expect(model.phase == .failed(APIError.offline.userMessage))
    await model.load()
    #expect(model.phase == .loaded)
    let rows = model.rows
    await api.failNext(with: .offline)
    await api.failNext(with: .offline)
    await model.load()
    #expect(model.phase == .loaded && model.rows == rows && model.refreshError == APIError.offline.userMessage)
  }

  @Test("one result loads by id, says when it is not there, and shows a result in hand without fetching")
  func resultById() async throws {
    let api = MockNettAPI()
    let upload = StatementImportModel(api: api, now: { SampleData.now })
    upload.choose(name: "nov.csv", data: csv)
    _ = await upload.importStatement()
    let id = try #require(upload.result?.importId)

    let model = ImportResultModel(id: id, api: api, now: { SampleData.now })
    await model.load()
    guard case .loaded(let words) = model.phase else {
      Issue.record("not loaded: \(model.phase)")
      return
    }
    #expect(words.title == "Reconciled to the cent")

    let missing = ImportResultModel(id: "missing", api: api, now: { SampleData.now })
    await missing.load()
    #expect(missing.phase == .notFound)
    #expect(ImportResultModel.notFoundTitle == "No import here")

    let calls = await api.calls.count
    let preloaded = ImportResultModel(id: id, api: api, preloaded: upload.result, now: { SampleData.now })
    await preloaded.load()
    if case .loaded = preloaded.phase {} else { Issue.record("preloaded result not shown") }
    #expect(await api.calls.count == calls)
  }

  @Test("a result that fails to load for another reason says why")
  func resultFails() async {
    let api = MockNettAPI()
    await api.failNext(with: .offline)
    await api.failNext(with: .offline)
    let model = ImportResultModel(id: "x", api: api, now: { SampleData.now })
    await model.load()
    #expect(model.phase == .failed(APIError.offline.userMessage))
  }

  @Test("the share extension hands the import to the app: a pending route and a deep link")
  func handoff() throws {
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent("nett-handoff-\(UUID().uuidString)")
    defer { try? FileManager.default.removeItem(at: directory) }
    try ImportHandoff.writePendingRoute(importId: "i-123", directory: directory, now: SampleData.now)
    let raw = try JSONSerialization.jsonObject(with: Data(contentsOf: directory.appendingPathComponent("pending-route.json"))) as? [String: Any]
    #expect(raw?["route"] as? String == "import/i-123")
    #expect(raw?["at"] is String)
    // The app's reader (`PendingRoute.take`) gets it once.
    #expect(PendingRoute.take(directory: directory, now: SampleData.now) == PendingRoute(route: "import/i-123", at: SampleData.now))
    #expect(PendingRoute.take(directory: directory, now: SampleData.now) == nil)
    #expect(ImportHandoff.deepLink(importId: "i-123", scheme: "nett")?.absoluteString == "nett://open/import/i-123")
  }
}

@Suite("Import: from an account's screen")
@MainActor
struct ImportPreselectTests {
  @Test("the account is chosen already; a place that takes no statements is not")
  func preselect() async {
    let api = MockNettAPI()
    let model = StatementImportModel(api: api, accountId: SampleData.Ids.comBank, now: { SampleData.now })
    #expect(model.accountHintId == SampleData.Ids.comBank)
    await model.loadOptions()
    #expect(model.accountHintId == SampleData.Ids.comBank)
    let cash = StatementImportModel(api: api, accountId: SampleData.Ids.cash, now: { SampleData.now })
    await cash.loadOptions()
    #expect(cash.accountHintId == nil)
  }
}
