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
