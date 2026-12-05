import Foundation
import Testing

@testable import NettKit

@Suite("Mock: Start over as the server answers it")
struct MockStartOverTests {
  @Test("refuses a phrase that does not match, a day after today and the demo, changing nothing")
  func refusals() async throws {
    let api = MockNettAPI()
    await #expect(throws: APIError.invalidInput("Type start over to confirm.")) {
      try await api.resetWorkspace(ResetWorkspaceInput(trackFrom: "2026-11-01", confirmation: "start"))
    }
    await #expect(throws: APIError.invalidInput("Nett can start counting today or earlier, not later")) {
      try await api.resetWorkspace(ResetWorkspaceInput(trackFrom: "2026-12-04", confirmation: "start over"))
    }
    await api.setDemo(true)
    await #expect(throws: APIError.permissionDenied("Start over is not available in the demo workspace")) {
      try await api.resetWorkspace(ResetWorkspaceInput(trackFrom: "2026-11-01", confirmation: "start over"))
    }
    #expect(try await api.transactions(TransactionFilter()).items.isEmpty == false)
  }

  @Test("says what each line holds until the ledger is reset, then nothing")
  func summaries() async throws {
    let api = MockNettAPI()
    let before = try await api.workspace()
    #expect(before.deletes.first { $0.label == "Every transaction" }?.summary == "38 transactions")
    #expect(before.deletes.contains { $0.summary == nil }, "a line with nothing to count says nothing")
    _ = try await api.resetWorkspace(ResetWorkspaceInput(trackFrom: "2026-12-01", confirmation: "start over"))
    #expect(try await api.workspace().deletes.allSatisfy { $0.summary == nil })
  }

  @Test("keeps phones, tokens and the log; setup starts again with the phone's step done")
  func keeps() async throws {
    let api = MockNettAPI()
    let devices = try await api.devices()
    _ = try await api.resetWorkspace(ResetWorkspaceInput(trackFrom: "2026-12-01", confirmation: "start over"))
    #expect(try await api.devices() == devices)
    let profile = try await api.me()
    #expect(profile.trackFrom == "2026-12-01")
    #expect(!profile.onboarding.accountsDone && profile.onboarding.shortcutDone && !profile.onboarding.dismissed)
    #expect(try await api.accounts().accounts.allSatisfy { $0.systemRole != nil })
    #expect(try await api.audit(limit: 1, before: nil).first?.action == "app.reset_workspace")
  }

  @Test("PATCH trackFrom takes today or earlier, as the server")
  func trackFrom() async throws {
    let api = MockNettAPI()
    #expect(try await api.updateMe(ProfilePatch(trackFrom: "2026-12-03")).trackFrom == "2026-12-03")
    await #expect(throws: APIError.invalidInput("pick a date (YYYY-MM-DD) for Nett to start counting")) {
      try await api.updateMe(ProfilePatch(trackFrom: "2026-02-30"))
    }
  }
}
