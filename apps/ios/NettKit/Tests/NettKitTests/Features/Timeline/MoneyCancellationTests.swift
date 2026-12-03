import Foundation
import Testing
@testable import NettKit

/// A cancelled call (the screen went away, a refresh was let go) is not a failure: the Timeline,
/// Add and Import view models say nothing and recover on the next load. The live API throws
/// `CancellationError` for it.
@MainActor
@Suite("Timeline, Add, Import: cancellation stays silent")
struct MoneyCancellationTests {
  private struct Other: Error {}

  @Test("only cancellation has no words; anything else unknown reads as nett's side")
  func messages() {
    #expect(MoneyFeatures.message(CancellationError()) == nil)
    #expect(MoneyFeatures.message(APIError.offline) == APIError.offline.userMessage)
    #expect(MoneyFeatures.message(Other()) == APIError.server("").userMessage)
  }

  @Test("timeline: a cancelled first load is not an error and runs again next time")
  func timelineFirstLoad() async {
    let api = ScriptedAPI()
    await api.fail("transactions", with: CancellationError())
    let model = TimelineModel(api: api, now: { SampleData.now }, debounce: .zero, sleep: { _ in })
    await model.load()
    #expect(model.phase == .idle)
    await model.load()
    #expect(model.phase == .loaded && !model.sections.isEmpty)
  }

  @Test("timeline: a cancelled refresh or page keeps the rows and says nothing")
  func timelineRefreshAndPage() async {
    let api = ScriptedAPI()
    let model = TimelineModel(api: api, now: { SampleData.now }, debounce: .zero, sleep: { _ in })
    await model.load()
    let rows = model.sections
    await api.fail("transactions", with: CancellationError())
    await model.refresh()
    #expect(model.refreshError == nil && model.sections == rows)
    await api.fail("transactions", with: CancellationError())
    await model.loadMore()
    #expect(model.loadMoreError == nil && model.sections == rows && model.hasMore)
  }

  @Test("detail: a cancelled load stays loading, and a cancelled write says nothing")
  func detail() async throws {
    let api = ScriptedAPI()
    let id = try #require(SampleData.transactionDetails.first { $0.merchant == "SAMPLE BAKERY" }?.id)
    let model = TransactionDetailModel(id: id, api: api, now: { SampleData.now })
    await api.fail("transaction", with: CancellationError())
    await model.load()
    #expect(model.phase == .loading && model.actionError == nil)
    await model.load()
    #expect(model.phase == .loaded)
    let groceries = try #require(model.categories.first { $0.name == "Groceries" })
    await api.fail("editTransaction", with: CancellationError())
    #expect(await model.changeCategory(to: groceries) == nil)
    #expect(model.actionError == nil)
  }

  @Test("add and receipt: a cancelled load stays loading; a cancelled save says nothing")
  func addAndReceipt() async {
    let api = ScriptedAPI()
    let add = AddEntryModel(direction: .out, api: api, now: { SampleData.now })
    await api.fail("accounts", with: CancellationError())
    await add.load()
    #expect(add.phase == .loading)
    await add.load()
    #expect(add.phase == .ready)
    _ = add.amount.paste("850")
    await api.fail("addTransaction", with: CancellationError())
    #expect(await add.save() == nil)
    #expect(add.saveError == nil)

    let receipt = ReceiptModel(api: api, now: { SampleData.now }, encode: { .success(.init(data: $0, pixelWidth: 1, pixelHeight: 1)) })
    await receipt.load()
    await receipt.setPhoto(Data("photo".utf8))
    _ = receipt.total.paste("100")
    await api.fail("attachReceipt", with: CancellationError())
    #expect(await receipt.attach() == nil)
    #expect(receipt.attachError == nil)
  }

  @Test("import: cancelled upload, history and result say nothing")
  func importing() async throws {
    let api = ScriptedAPI()
    let upload = StatementImportModel(api: api, now: { SampleData.now })
    upload.choose(name: "nov.csv", data: Data("Date,Amount\n".utf8))
    await api.fail("importStatement", with: CancellationError())
    #expect(await upload.importStatement() == false)
    #expect(upload.importError == nil && upload.canImport)

    let history = ImportHistoryModel(api: api, now: { SampleData.now })
    await api.fail("imports", with: CancellationError())
    await history.load()
    #expect(history.phase == .loading)

    let result = ImportResultModel(id: "x", api: api, now: { SampleData.now })
    await api.fail("importResult", with: CancellationError())
    await result.load()
    #expect(result.phase == .loading)
  }
}
