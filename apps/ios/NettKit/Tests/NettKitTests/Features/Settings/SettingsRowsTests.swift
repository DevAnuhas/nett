import Foundation
import Testing

@testable import NettKit

/// UX audit, 9 Dec 2026 and D38 on Agents and tokens: "Done" hid a token that can't be shown again with no
/// warning, and "Agent tokens" headed an empty list.
@Suite("Settings: a new agent token is hidden on purpose, and its heading only heads tokens")
@MainActor
struct AgentsCreatedTokenTests {
  func model(isDemo: Bool = false) -> (AgentsModel, MockNettAPI) {
    let api = MockNettAPI()
    return (AgentsModel(api: api, supabaseURL: URL(string: "https://project.supabase.test")!, isDemo: isDemo), api)
  }

  func created(_ model: AgentsModel) async throws {
    model.newName = "Claude Code"
    await model.create()
    try #require(model.created != nil)
  }

  @Test("the button says what it does")
  func words() {
    #expect(AgentsModel.hideLabel == "Hide the token")
    #expect(AgentsModel.HideConfirm.title == "Hide the token?")
    #expect(AgentsModel.HideConfirm.message.contains("can't be shown again"))
    #expect(!AgentsModel.createNote.contains("transaction"), "how it is built is not the person's concern")
  }

  @Test("a token never copied asks before hiding; once copied it hides at once")
  func confirmUntilCopied() async throws {
    let (model, _) = model()
    await model.load()
    #expect(!model.hideNeedsConfirmation, "nothing to hide")
    try await created(model)
    #expect(model.hideNeedsConfirmation)
    model.noteCopied()
    #expect(!model.hideNeedsConfirmation)
    model.dismissCreated()
    #expect(model.created == nil && !model.copiedCreated)
  }

  @Test("each new token starts uncopied, whatever happened to the last one")
  func newTokenStartsUncopied() async throws {
    let (model, _) = model()
    await model.load()
    try await created(model)
    model.noteCopied()
    try await created(model)
    #expect(model.hideNeedsConfirmation)
  }

  @Test("a copy with no token shown is ignored")
  func copyWithoutToken() {
    let (model, _) = model()
    model.noteCopied()
    #expect(!model.copiedCreated)
  }

  @Test("Agent tokens heads its list only while there is a token")
  func heading() async throws {
    let (model, _) = model()
    await model.load()
    #expect(model.showsTokensHeading && model.showsTokensSection)
    let token = try #require(model.tokens.first)
    #expect(await model.revoke(token: token))
    #expect(!model.showsTokensHeading)
    #expect(!model.showsTokensSection, "nothing to show: no tokens, no problem, no note")
  }

  @Test("the section stays for a problem or the demo's note, without its heading")
  func sectionForNotes() async throws {
    let (demo, _) = model(isDemo: true)
    await demo.load()
    let token = try #require(demo.tokens.first)
    #expect(await demo.revoke(token: token))
    #expect(demo.demoNote != nil)
    #expect(demo.showsTokensSection && !demo.showsTokensHeading)

    let (failing, api) = model()
    await api.failNext(with: .offline)
    await failing.load()
    #expect(failing.loadError != nil)
    #expect(failing.showsTokensSection && !failing.showsTokensHeading)
  }

  @Test("the last token gone in the demo, where nothing can be created: focus goes to the MCP URL")
  func focusInDemo() async throws {
    let (demo, _) = model(isDemo: true)
    await demo.load()
    let token = try #require(demo.tokens.first)
    try #require(demo.tokens.count == 1)
    #expect(await demo.revoke(token: token))
    #expect(demo.focusAfterRevoke?.target == .mcpURL)
  }

  @Test("of two tokens, revoking the last leaves the heading: focus goes to it")
  func focusWithTokensLeft() async throws {
    let (model, _) = model()
    await model.load()
    try await created(model)
    model.dismissCreated()
    let last = try #require(model.tokens.last)
    try #require(model.tokens.count == 2)
    #expect(await model.revoke(token: last))
    #expect(model.focusAfterRevoke?.target == .tokensHeading)
  }
}

/// UX audit, 9 Dec 2026 and D34 on Passkeys: Rename and Remove are visible buttons, each showing its own
/// work, and VoiceOver focus goes to the next passkey after a removal, else the list's heading.
@Suite("Settings: passkey rows")
@MainActor
struct PasskeyRowsTests {
  let clock = TestClock()

  func model(_ replies: [RecordingTransport.Reply]) -> PasskeysModel {
    let (client, sessions, _, _) = Shell.auth(replies, clock: clock)
    return PasskeysModel(account: PasskeyAccount(client: client, sessions: sessions), isDemo: false)
  }

  @Test("removing the first passkey moves focus to the next; removing the last, to the heading")
  func focusAfterRemove() async throws {
    let model = model([.json(200, Shell.passkeyListJSON), .empty(204), .empty(204)])
    await model.load()
    let items = try #require(model.items)
    try #require(items.count == 2)
    #expect(await model.remove(items[0]))
    #expect(model.focusAfterRemove?.target == .item(items[1].id))
    let first = model.focusAfterRemove?.serial
    #expect(await model.remove(items[1]))
    #expect(model.focusAfterRemove?.target == .heading)
    #expect(model.focusAfterRemove?.serial != first, "a new request each time")
    #expect(PasskeysModel.heading == "Your passkeys")
  }

  @Test("no work is left marked once a rename or a removal ends, worked or refused")
  func workEnds() async throws {
    let model = model([.json(200, Shell.passkeyListJSON), .failure(.offline)])
    await model.load()
    let first = try #require(model.items?.first)
    #expect(!(await model.rename(first, to: "   ")), "refused before any request")
    #expect(!(await model.remove(first)), "offline")
    #expect(model.renaming.isEmpty && model.removing.isEmpty && model.working.isEmpty)
    #expect(model.focusAfterRemove == nil, "nothing was removed")
  }
}

/// UX audit, 9 Dec 2026: the urgent-alert threshold said "rupees" whatever the currency, showed the saved
/// value ungrouped ("10000"), and its placeholder wasn't the default.
@Suite("Settings: the alert threshold's words")
@MainActor
struct ThresholdWordsTests {
  @Test("grouped, any currency, the default as the placeholder")
  func words() async throws {
    let api = MockNettAPI()
    var profile = try await api.me()
    profile.pushThresholdMajor = 10_000
    let model = NotificationsModel(
      profile: profile, api: api, permissions: FakePermissions(current: .allowed), registerForRemote: {})
    #expect(model.thresholdText == "10,000")
    #expect(!model.hasChanges, "the grouped text is the saved value")
    #expect(NotificationsModel.thresholdPrompt == "10,000")
    #expect(!NotificationsModel.invalidThreshold.contains("rupees"))
    #expect(NotificationsModel.groupedThreshold(0) == "0")
    #expect(NotificationsModel.groupedThreshold(100_000_000) == "100,000,000")
    #expect(NotificationsModel.groupedThreshold(-5) == "0", "never a negative")
  }
}

/// UX audit, 9 Dec 2026: Text capture's dash and token wording, and the memory editor's bare "Save".
@Suite("Settings: words that say what they mean")
@MainActor
struct SettingsWordsTests {
  @Test("a Bank SMS date that hasn't happened says Not yet")
  func notYet() throws {
    let dates = SettingsDates(now: SampleData.now, timeZone: try #require(TimeZone(identifier: "Asia/Colombo")))
    #expect(TextCaptureModel.healthDate(nil, dates: dates) == "Not yet")
    #expect(TextCaptureModel.healthDate(SampleData.now, dates: dates).hasPrefix("today, "))
  }

  @Test("Text capture speaks of this iPhone, not of a token no one sees")
  func captureIntro() {
    #expect(!TextCaptureModel.intro.contains("token"))
    #expect(TextCaptureModel.intro.contains("never read your ledger"))
  }

  @Test("the memory editor's primary names its outcome")
  func memorySave() {
    #expect(MemoryEditModel.saveLabel != "Save")
    #expect(MemoryEditModel.saveLabel.hasPrefix("Save "))
  }
}
