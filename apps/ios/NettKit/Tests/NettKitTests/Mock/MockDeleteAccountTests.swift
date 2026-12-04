import Foundation
import Testing

@testable import NettKit

@Suite("Mock: Delete account as the server answers it")
struct MockDeleteAccountTests {
  @Test("lists everything Start over has, deleted and kept alike, with the phrase")
  func list() async throws {
    let api = MockNettAPI()
    let view = try await api.accountDeletion()
    #expect(view.deletes == MockState.startOverDeletes + MockState.startOverKeeps)
    #expect(view.phrase == "delete my account")
    #expect(!view.isDemo)
    await api.setDemo(true)
    #expect(try await api.accountDeletion().isDemo)
  }

  @Test("refuses another phrase and the demo, changing nothing")
  func refusals() async throws {
    let api = MockNettAPI()
    // The sample already has a revoked phone: what matters is that nothing changes.
    let devices = try await api.devices()
    let agents = try await api.agents()
    await #expect(throws: APIError.invalidInput("Type delete my account to confirm.")) {
      try await api.deleteAccount(DeleteAccountInput(confirmation: "delete"))
    }
    await api.setDemo(true)
    await #expect(throws: APIError.permissionDenied("The demo workspace cannot be deleted")) {
      try await api.deleteAccount(DeleteAccountInput(confirmation: "delete my account"))
    }
    #expect(try await api.devices() == devices)
    #expect(try await api.agents() == agents)
  }

  @Test("a deletion that stops still switches every way in off, and trying again finishes it")
  func stopThenFinish() async throws {
    let api = MockNettAPI()
    let stopped = DeleteAccountAnswer.stopped(at: .files, words: MockNettAPI.stoppedWords(at: .files))
    let unconfirmed = DeleteAccountAnswer.unconfirmed(words: MockNettAPI.unconfirmedWords)
    await api.scriptDeletion([stopped, unconfirmed])
    let input = DeleteAccountInput(confirmation: " Delete my  account ")
    #expect(try await api.deleteAccount(input) == stopped)
    #expect(try await api.devices().allSatisfy { $0.revokedAt != nil })
    let agents = try await api.agents()
    #expect(agents.tokens.allSatisfy { $0.revokedAt != nil } && agents.grants.allSatisfy { $0.revokedAt != nil })
    #expect(try await api.deleteAccount(input) == unconfirmed)
    #expect(try await api.deleteAccount(input) == .deleted(filesLeft: false))
  }

  @Test("the mock's words are the server's: its source word for word, and the recorded stop")
  func wordsAreTheServers() throws {
    let source = String(decoding: try KitRepo.data("packages/server/src/account-deletion-words.ts"), as: UTF8.self)
    let all = [MockNettAPI.stoppedWords(at: .files), MockNettAPI.stoppedWords(at: .account), MockNettAPI.unconfirmedWords]
    for words in all {
      #expect(source.contains("'\(words.title)'"), "\(words.title)")
      #expect(source.contains("'\(words.message)'"), "\(words.message)")
    }
    let fixture = try KitRepo.data("packages/app-api/fixtures/post-account-delete-stopped.json")
    let response = try #require((try JSONSerialization.jsonObject(with: fixture) as? [String: Any])?["response"] as? [String: Any])
    let body = try JSONSerialization.data(withJSONObject: try #require(response["body"]))
    let recorded = try JSONDecoder().decode(DeleteAccountAnswer.self, from: body)
    #expect(recorded == .stopped(at: .files, words: MockNettAPI.stoppedWords(at: .files)))
  }

  @Test("once deleted, every call is refused as an ended session is")
  func goneAfter() async throws {
    let api = MockNettAPI()
    await api.scriptDeletion([.deleted(filesLeft: true)])
    #expect(try await api.deleteAccount(DeleteAccountInput(confirmation: "delete my account")) == .deleted(filesLeft: true))
    await #expect(throws: APIError.unauthorized) { try await api.me() }
    await #expect(throws: APIError.unauthorized) {
      try await api.deleteAccount(DeleteAccountInput(confirmation: "delete my account"))
    }
  }
}
