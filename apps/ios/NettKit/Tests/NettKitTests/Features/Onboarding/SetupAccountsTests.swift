import Foundation
import Testing

@testable import NettKit

/// UX audit, 9 Dec 2026: setup's first step swallowed a failed read of the accounts and spun for good, with
/// no error and no way to try again.
@Suite("Onboarding: the accounts step ends in a list or a reason, never an endless spinner")
@MainActor
struct SetupAccountsTests {
  @Test("the accounts already added, cash aside")
  func loads() async throws {
    let model = SetupAccountsModel(api: MockNettAPI())
    #expect(model.accounts == nil && model.loadError == nil)
    await model.load()
    let accounts = try #require(model.accounts)
    #expect(!accounts.isEmpty)
    #expect(!accounts.contains { $0.kind == .cash })
    #expect(model.loadError == nil && !model.isLoading)
  }

  @Test("a failed first read says why; Try again loads the list and clears it")
  func failedThenRetried() async {
    let api = MockNettAPI()
    let model = SetupAccountsModel(api: api)
    await api.failNext(with: .offline)
    await model.load()
    #expect(model.accounts == nil)
    #expect(model.loadError == APIError.offline.userMessage)
    #expect(!model.isLoading, "the spinner stops: the step shows the reason and Try again")
    await model.load()
    #expect(model.accounts != nil)
    #expect(model.loadError == nil)
  }

  @Test("a later failure keeps the list shown and says so")
  func laterFailure() async {
    let api = MockNettAPI()
    let model = SetupAccountsModel(api: api)
    await model.load()
    let shown = model.accounts
    await api.failNext(with: .offline)
    await model.load()
    #expect(model.accounts == shown)
    #expect(model.loadError == APIError.offline.userMessage)
  }

  /// Review of #117, 10 Dec 2026: a refresh asked for while the first read ran (a sheet that added an
  /// account closed) was dropped, and the new account stayed off the list.
  @Test("a read asked for during a read runs once more after it, however many times it was asked")
  func askedDuringARead() async {
    // The first read is held at a gate while the asks come in: no sleeps and no waiting in a loop
    // (10 Dec 2026: a loop waiting for `isLoading` could miss a read that had already ended, and
    // spun for good).
    let api = GatedAPI()
    await api.hold(.accounts)
    let model = SetupAccountsModel(api: api)
    let first = Task { await model.load() }
    await api.arrived(.accounts)
    await model.load()
    await model.load()
    #expect(model.isLoading, "the asks return at once; the first read is still running")
    await api.release(.accounts)
    await first.value
    #expect(await api.calls.filter { $0 == .accounts }.count == 2, "the first read and one more, not one per ask")
    #expect(model.accounts != nil && model.loadError == nil && !model.isLoading)
    await model.load()
    #expect(await api.calls.filter { $0 == .accounts }.count == 3, "nothing left queued: the next ask reads at once")
  }

  @Test("a read asked for during a cancelled read is not run: the step that asked is gone")
  func askedDuringACancelledRead() async {
    let api = GatedAPI()
    await api.hold(.accounts)
    let model = SetupAccountsModel(api: api)
    let first = Task { await model.load() }
    await api.arrived(.accounts)
    await model.load()
    first.cancel()
    // A cancelled request throws, as URLSession's does; the cancelled read and the ask end there.
    await api.fail(.accounts, with: .offline)
    await api.release(.accounts)
    await first.value
    #expect(await api.calls.filter { $0 == .accounts }.count == 1)
    #expect(model.loadError == nil && model.accounts == nil && !model.isLoading)
  }

  @Test("a cancelled read says nothing")
  func cancelled() async {
    let model = SetupAccountsModel(api: MockNettAPI(latency: .seconds(30)))
    let task = Task { await model.load() }
    task.cancel()
    await task.value
    #expect(model.loadError == nil && model.accounts == nil && !model.isLoading)
  }

  @Test("the title over the reason")
  func words() {
    #expect(SetupAccountsModel.loadFailed == "Couldn't load your accounts")
  }
}
