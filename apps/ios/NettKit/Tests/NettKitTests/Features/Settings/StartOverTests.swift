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

  @Test("the reset limit is said in the server's words: one source for the limit and the real wait")
  func limitInServerWords() {
    let words = "You started over 4 times in the last hour. Try again in 20 minutes."
    let refused = APIError(serverCode: "rate_limited", message: words, retryAfter: 1_200)
    #expect(APIError.userMessage(for: refused) == words)
    // Without server words (a bare 429, or GoTrue's limit), the usual wait in words.
    #expect(APIError.rateLimited(retryAfter: 1_200).userMessage == "Too many requests at once. Try again in 20 minutes.")
    #expect(APIError.userMessage(for: CancellationError()) == nil)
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

  @Test("VoiceOver reads a deleted line with what it holds, or its words alone when it holds nothing")
  func spokenLine() {
    let counted = WorkspaceView.DeleteLine(label: "Every transaction", summary: "1,204 transactions")
    #expect(StartOverModel.spoken(counted) == "Every transaction, 1,204 transactions")
    #expect(StartOverModel.spoken(WorkspaceView.DeleteLine(label: "Alerts already sent", summary: nil)) == "Alerts already sent")
  }

  @Test("a deleted line carries what it holds in the server's words; an older server's rows are ignored")
  func deleteLineSummaries() throws {
    func decode(_ deletes: String) throws -> WorkspaceView {
      let json = #"""
        {"deletes":[\#(deletes)],"keeps":[{"label":"The activity log"}],
         "trackFrom":null,"defaultTrackFrom":"2026-12-01","today":"2026-12-04","phrase":"start over","isDemo":false}
        """#
      return try JSONDecoder().decode(WorkspaceView.self, from: Data(json.utf8))
    }
    let counted = try decode(#"{"label":"Every transaction","summary":"1,204 transactions"}"#)
    #expect(counted.deletes == [WorkspaceView.DeleteLine(label: "Every transaction", summary: "1,204 transactions")])
    let empty = try decode(#"{"label":"Every transaction","summary":null}"#)
    let older = try decode(#"{"label":"Every transaction","rows":3}"#)
    #expect(empty == older, "no summary (null, or a server from before the counts): nothing to show")
    #expect(older.deletes == [WorkspaceView.DeleteLine(label: "Every transaction", summary: nil)])
    #expect(older.keeps == [WorkspaceView.Line(label: "The activity log")])
    // Written back, a line keeps its null, as the server sent it.
    let line = String(decoding: try JSONEncoder().encode(empty.deletes[0]), as: UTF8.self)
    #expect(line.contains(#""summary":null"#))
  }
}
