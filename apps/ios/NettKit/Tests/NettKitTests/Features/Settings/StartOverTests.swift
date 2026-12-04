import Foundation
import Testing

@testable import NettKit

@Suite("Settings: Start over")
@MainActor
struct StartOverModelTests {
  /// A loaded model over a fresh mock (today 3 Dec 2026 in Colombo).
  func loaded(demo: Bool = false) async -> (StartOverModel, MockNettAPI) {
    let api = MockNettAPI()
    if demo { await api.setDemo(true) }
    let model = StartOverModel(api: api, timeZone: SampleData.timeZone)
    await model.load()
    return (model, api)
  }

  @Test("lists what goes and what stays in the server's words, and starts the picker on the 1st")
  func load() async throws {
    let (model, _) = await loaded()
    let view = try #require(model.view)
    #expect(view.deletes.map(\.label).first == "Your accounts, categories and people")
    #expect(view.keeps.map(\.label).contains("Phones that forward SMS, with their tokens"))
    #expect(model.selection?.description == "2026-12-01")
    #expect(model.today?.description == "2026-12-03")
    #expect(model.isAvailable && model.canAsk && !model.canConfirm)
    #expect(model.phrasePrompt == "Type start over to confirm")
  }

  @Test("the consequence says what goes and the day Nett counts from")
  func consequence() async {
    let (model, _) = await loaded()
    #expect(
      model.consequence
        == "Everything listed under Deletes goes, for good. Then Nett counts from 1 Dec and you set it up again.")
    model.selection = LocalDate(year: 2026, month: 11, day: 15)
    #expect(model.consequence.contains("Nett counts from 15 Nov"))
  }

  @Test("the footnote counts every row the reset deletes, in words")
  func footnote() async {
    #expect(StartOverModel.deletesFootnote(rows: 0) == nil)
    #expect(StartOverModel.deletesFootnote(rows: 1) == "1 record in all.")
    #expect(StartOverModel.deletesFootnote(rows: 1_240) == "1,240 records in all.")
    let (model, _) = await loaded()
    #expect(model.deletedRows == model.view?.deletes.reduce(0) { $0 + $1.rows })
    #expect(model.deletesFootnote == StartOverModel.deletesFootnote(rows: model.deletedRows))
  }

  @Test("the button works only once the phrase matches, with a day up to today")
  func gating() async {
    let (model, _) = await loaded()
    model.typed = "start"
    #expect(!model.canConfirm)
    model.typed = "Start over "
    #expect(model.canConfirm)
    model.selection = LocalDate(year: 2026, month: 12, day: 4)
    #expect(!model.canAsk && !model.canConfirm)
  }

  @Test("starting over sends the day and what was typed; the mock's ledger is then empty")
  func startOver() async throws {
    let (model, api) = await loaded()
    model.selection = LocalDate(year: 2026, month: 11, day: 1)
    model.typed = "Start over"
    let result = try #require(await model.startOver())
    #expect(result.trackFrom == "2026-11-01" && result.deletedTotal > 0)
    #expect(model.result == result)
    #expect(await api.calls.suffix(1) == ["resetWorkspace"])
    let after = try await api.workspace()
    #expect(after.trackFrom == "2026-11-01")
    #expect(try await api.transactions(TransactionFilter()).items.isEmpty)
    #expect(try await api.devices().isEmpty == false)
  }

  @Test("nothing is sent before the phrase matches")
  func notBeforePhrase() async {
    let (model, api) = await loaded()
    model.typed = "start"
    #expect(await model.startOver() == nil)
    #expect(!(await api.calls.contains("resetWorkspace")))
  }

  @Test("the demo sees the lists and cannot start over")
  func demo() async {
    let (model, api) = await loaded(demo: true)
    model.typed = "start over"
    #expect(model.view?.isDemo == true && !model.isAvailable && !model.canAsk)
    #expect(await model.startOver() == nil)
    #expect(!(await api.calls.contains("resetWorkspace")))
  }

  @Test("a refusal is said in the server's words, and nothing changes")
  func refusal() async throws {
    let (model, api) = await loaded()
    model.typed = "start over"
    await api.failNext(with: .permissionDenied("Start over is not available in the demo workspace"))
    #expect(await model.startOver() == nil)
    #expect(model.resetError == "Start over is not available in the demo workspace")
    #expect(model.result == nil && !model.isResetting)
    #expect(try await api.transactions(TransactionFilter()).items.isEmpty == false)
  }

  @Test("the reset limit has its own words; the minute limit keeps the usual ones")
  func limits() {
    #expect(
      StartOverModel.message(for: APIError.rateLimited(retryAfter: 1_800))
        == "You can start over 3 times an hour. Try again in 30 minutes.")
    #expect(StartOverModel.message(for: APIError.rateLimited(retryAfter: 61)) == "You can start over 3 times an hour. Try again in 2 minutes.")
    #expect(StartOverModel.message(for: APIError.rateLimited(retryAfter: 12)) == APIError.rateLimited(retryAfter: 12).userMessage)
    #expect(StartOverModel.message(for: CancellationError()) == nil)
  }

  @Test("closing the confirmation forgets what was typed and the last failure")
  func cancel() async {
    let (model, api) = await loaded()
    model.typed = "start over"
    await api.failNext(with: .offline)
    _ = await model.startOver()
    #expect(model.resetError != nil)
    model.cancel()
    #expect(model.typed.isEmpty && model.resetError == nil)
  }

  @Test("a failed load says why; a reload keeps the day picked")
  func reload() async {
    let api = MockNettAPI()
    let model = StartOverModel(api: api, timeZone: SampleData.timeZone)
    await api.failNext(with: .offline)
    await model.load()
    #expect(model.loadError == APIError.offline.userMessage && model.view == nil && !model.canAsk)
    await model.load()
    model.selection = LocalDate(year: 2026, month: 10, day: 2)
    await model.load()
    #expect(model.selection?.description == "2026-10-02")
  }

  @Test("kept lines decode as labels only, as the server sends them; deletes keep their rows (review-32)")
  func keptLinesAreLabels() throws {
    let json = #"""
      {"deletes":[{"label":"Every transaction","rows":3}],"keeps":[{"label":"The activity log"}],
       "trackFrom":null,"defaultTrackFrom":"2026-12-01","today":"2026-12-04","phrase":"start over","isDemo":false}
      """#
    let view = try JSONDecoder().decode(WorkspaceView.self, from: Data(json.utf8))
    #expect(view.keeps == [WorkspaceView.KeptLine(label: "The activity log")])
    #expect(view.deletes == [WorkspaceView.Line(label: "Every transaction", rows: 3)])
  }
}
