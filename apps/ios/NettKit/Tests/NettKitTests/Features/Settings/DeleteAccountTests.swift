import Foundation
import Testing

@testable import NettKit

@Suite("Settings: Delete account")
@MainActor
struct DeleteAccountModelTests {
  /// Words no copy in the app has: the screen can only show them by showing what the server sent.
  static let serverWords = DeleteAccountWords(title: "Sample heading", message: "Sample sentences from the server.")
  static let shown = DeleteAccountProblem(
    title: "Sample heading", message: "Sample sentences from the server.", retryable: true)

  /// A loaded model over `api` (a fresh mock unless given).
  func loaded(_ api: any NettAPI = MockNettAPI()) async -> DeleteAccountModel {
    let model = DeleteAccountModel(api: api)
    await model.load()
    return model
  }

  @Test("lists everything that goes in the server's words, with the phrase to type")
  func load() async throws {
    let model = await loaded()
    let view = try #require(model.view)
    #expect(view.deletes.first == "Your accounts, categories and people")
    #expect(view.deletes.contains("Your sign-in, passkeys and settings"))
    #expect(model.isAvailable && model.canAsk && !model.canConfirm)
    #expect(model.phrasePrompt == "Type delete my account to confirm")
    #expect(model.confirmLabel == "Delete my account for good")
  }

  @Test("a list that cannot load says why, and loads on Try again")
  func loadFails() async throws {
    let api = ScriptedAPI()
    await api.fail("accountDeletion", with: APIError.offline)
    let model = await loaded(api)
    #expect(model.view == nil && model.loadError == APIError.offline.userMessage)
    #expect(!model.canAsk)
    await model.load()
    #expect(model.view != nil && model.loadError == nil)
  }

  @Test("the button works only once the phrase matches, case and spaces forgiven")
  func gating() async {
    let model = await loaded()
    model.typed = "delete my"
    #expect(!model.canConfirm)
    model.typed = "  Delete my   ACCOUNT "
    #expect(model.canConfirm)
  }

  @Test("nothing is sent before the phrase matches")
  func notBeforePhrase() async {
    let api = MockNettAPI()
    let model = await loaded(api)
    model.typed = "delete"
    #expect(await model.delete() == nil)
    #expect(!(await api.calls.contains("deleteAccount")))
  }

  @Test("the demo sees the list and cannot delete")
  func demo() async {
    let api = MockNettAPI()
    await api.setDemo(true)
    let model = await loaded(api)
    model.typed = "delete my account"
    #expect(model.view?.isDemo == true && !model.isAvailable && !model.canAsk)
    #expect(await model.delete() == nil)
    #expect(!(await api.calls.contains("deleteAccount")))
  }

  @Test("deleting sends what was typed; once gone the account answers nothing more")
  func deletes() async throws {
    let api = MockNettAPI()
    let model = await loaded(api)
    model.typed = "Delete my account"
    #expect(await model.delete() == .deleted(filesLeft: false))
    #expect(model.end == .deleted(filesLeft: false))
    #expect(model.problem == nil && !model.isDeleting)
    #expect(!model.canAsk, "nothing to delete twice")
    #expect(await api.calls.suffix(1) == ["deleteAccount"])
    await #expect(throws: APIError.unauthorized) { try await api.me() }
  }

  @Test("a deletion whose sweep failed says a file may be left")
  func filesLeft() async {
    let api = MockNettAPI()
    await api.scriptDeletion([.deleted(filesLeft: true)])
    let model = await loaded(api)
    model.typed = "delete my account"
    #expect(await model.delete() == .deleted(filesLeft: true))
  }

  @Test(
    "a deletion that stops shows the server's words as they came, and Try again finishes it",
    arguments: [DeleteAccountStop.files, .account])
  func stopped(_ step: DeleteAccountStop) async {
    let api = MockNettAPI()
    await api.scriptDeletion([.stopped(at: step, words: Self.serverWords)])
    let model = await loaded(api)
    model.typed = "delete my account"
    #expect(await model.delete() == nil)
    #expect(model.problem == Self.shown)
    #expect(model.confirmLabel == "Try again" && model.canConfirm)
    #expect(await model.delete() == .deleted(filesLeft: false))
    #expect(model.problem == nil)
  }

  @Test("an unconfirmed deletion shows the server's words as they came, with Try again")
  func unconfirmed() async {
    let api = MockNettAPI()
    await api.scriptDeletion([.unconfirmed(words: Self.serverWords)])
    let model = await loaded(api)
    model.typed = "delete my account"
    #expect(await model.delete() == nil)
    #expect(model.problem == Self.shown)
    #expect(model.confirmLabel == "Try again")
  }

  @Test("a deletion refused for an ended session ends as signed out: probably deleted, no problem shown")
  func endedSession() async {
    let api = ScriptedAPI()
    await api.fail("deleteAccount", with: APIError.unauthorized)
    let model = await loaded(api)
    model.typed = "delete my account"
    #expect(await model.delete() == .signedOut)
    #expect(model.end == .signedOut && model.problem == nil && !model.canAsk)
  }

  @Test("a retry after a lost answer that finds every session ended: signed out, not 'no answer' again")
  func retryAfterCut() async {
    let api = ScriptedAPI()
    await api.fail("deleteAccount", with: DeleteAccountUnconfirmed(cause: .server("HTTP 546")))
    await api.fail("deleteAccount", with: APIError.unauthorized)
    let model = await loaded(api)
    model.typed = "delete my account"
    #expect(await model.delete() == nil)
    #expect(model.problem == DeleteAccountModel.couldNotConfirm && model.confirmLabel == "Try again")
    #expect(await model.delete() == .signedOut)
    #expect(model.problem == nil)
  }

  @Test("an unconfirmed deletion (a cut, a 5xx, no answer) says the app can't tell, and offers Try again")
  func unconfirmedAnswer() async {
    let api = ScriptedAPI()
    await api.fail("deleteAccount", with: DeleteAccountUnconfirmed(cause: .offline))
    let model = await loaded(api)
    model.typed = "delete my account"
    #expect(await model.delete() == nil)
    #expect(model.problem == DeleteAccountModel.couldNotConfirm)
    #expect(model.confirmLabel == "Try again" && model.canConfirm)
    #expect(await model.delete() == .deleted(filesLeft: false))
  }

  @Test("closing the confirmation forgets what was typed and the last problem")
  func cancel() async {
    let api = MockNettAPI()
    await api.scriptDeletion([.stopped(at: .account, words: Self.serverWords)])
    let model = await loaded(api)
    model.typed = "delete my account"
    await model.delete()
    model.cancel()
    #expect(model.typed.isEmpty && model.problem == nil)
    #expect(model.confirmLabel == "Delete my account for good")
  }

  @Test("refusals before anything changed: a heading over the server's own sentences")
  func refusals() {
    let phrase = DeleteAccountModel.problem(for: APIError.invalidInput("Type delete my account to confirm."))
    #expect(phrase == DeleteAccountProblem(title: "Nothing was deleted", message: "Type delete my account to confirm.", retryable: false))
    let demo = DeleteAccountModel.problem(for: APIError.permissionDenied("The demo workspace cannot be deleted"))
    #expect(demo == DeleteAccountProblem(title: "Can’t delete this account", message: "The demo workspace cannot be deleted", retryable: false))
    let limit = DeleteAccountModel.problem(for: APIError.rateLimited(retryAfter: 20, message: "Too many requests at once. Try again in 20 seconds."))
    #expect(limit?.title == "Nothing was deleted" && limit?.message.contains("20 seconds") == true && limit?.retryable == true)
    for error in [APIError.notFound("x"), .unsupported("x"), .payloadTooLarge("x")] {
      #expect(DeleteAccountModel.problem(for: error) == DeleteAccountModel.couldNotStart, "\(error)")
    }
    let switchedOff = "Deleting your account isn't available right now. Nothing was deleted."
    #expect(
      DeleteAccountModel.problem(for: APIError.conflict(switchedOff))
        == DeleteAccountProblem(title: "Nothing was deleted", message: switchedOff, retryable: false))
  }

  @Test("anything that may have come after the deletion began is a lost answer, never 'nothing deleted'")
  func ambiguous() {
    for error in [APIError.server("boom"), .serviceUnavailable, .offline, .decoding("status")] {
      #expect(DeleteAccountModel.problem(for: error) == DeleteAccountModel.couldNotConfirm, "\(error)")
    }
    #expect(DeleteAccountModel.problem(for: URLError(.timedOut)) == DeleteAccountModel.couldNotConfirm)
    for cause in [APIError.server("HTTP 546"), .serviceUnavailable, .offline, .decoding("status")] {
      #expect(
        DeleteAccountModel.problem(for: DeleteAccountUnconfirmed(cause: cause)) == DeleteAccountModel.couldNotConfirm)
    }
    #expect(!DeleteAccountModel.couldNotConfirm.message.contains("data is safe"))
    #expect(DeleteAccountModel.couldNotConfirm.title != DeleteAccountModel.nothingDeletedTitle)
  }

  @Test("a refused session and a cancelled call show nothing: the session guard signs out")
  func silent() {
    #expect(DeleteAccountModel.problem(for: APIError.unauthorized) == nil)
    #expect(DeleteAccountModel.problem(for: CancellationError()) == nil)
  }

  @Test("the privacy page's deletion section, with or without a trailing slash on the web URL")
  func privacyURL() throws {
    for base in ["https://nett.example", "https://nett.example/"] {
      let url = DeleteAccountModel.privacyURL(webURL: try #require(URL(string: base)))
      #expect(url.absoluteString == "https://nett.example/privacy#deletion")
    }
  }
}

@Suite("Settings: the deleted screen's words")
struct DeletedAccountWordsTests {
  @Test("never says every file is gone when one may be left")
  func filesLeft() {
    let left = DeletedAccount(filesLeft: true).whatWent
    #expect(left.contains("except any file that was still uploading"))
    #expect(!left.contains("statement files, receipt photos"))
    let clean = DeletedAccount(filesLeft: false).whatWent
    #expect(clean.contains("statement files, receipt photos") && !clean.contains("except"))
    #expect(left.hasSuffix(".") && clean.hasSuffix("."))
  }
}
