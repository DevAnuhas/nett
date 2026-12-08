import Foundation
import Testing

@testable import NettKit

/// Settings › AI (docs/ai.md §8): the switch shows whether AI runs, turning it on needs agreement to
/// the current disclosure first, Agree records the version shown, and the demo never changes it.
@Suite("Settings: the AI switch and the disclosure")
@MainActor
struct AISettingsTests {
  nonisolated static let agreed = AIConsent(version: AIDisclosure.current.version, at: "2026-12-01T10:00:00.000Z")
  nonisolated static let older = AIConsent(version: "2026-11-01-draft", at: "2026-11-01T10:00:00.000Z")

  /// The mock with the person agreed to the current disclosure, and their switch as `on`.
  func agreedMock(on: Bool) async throws -> (MockNettAPI, AIProfileFields) {
    let api = MockNettAPI()
    let profile = try await api.updateMe(
      ProfilePatch(aiEnabled: on, aiConsent: .init(version: AIDisclosure.current.version)))
    return (api, try #require(profile.aiFields))
  }

  @Test(
    "the row's value: on only when on and agreed to this version; the demo is always off",
    arguments: [
      (true, agreed, false, AISettingsModel.Status.on),
      (true, nil, false, .needsAgreement),
      (true, older, false, .needsAgreement),
      (false, agreed, false, .off),
      (false, nil, false, .off),
      (true, agreed, true, .demo),
      (false, nil, true, .demo),
    ] as [(Bool, AIConsent?, Bool, AISettingsModel.Status)])
  func status(_ on: Bool, _ consent: AIConsent?, _ isDemo: Bool, _ expected: AISettingsModel.Status) {
    #expect(AISettingsModel.status(AIProfileFields.sample(on: on, consent: consent), isDemo: isDemo) == expected)
  }

  @Test("turning it on without agreement shows the disclosure and saves nothing until Agree")
  func onShowsDisclosure() async throws {
    let api = MockNettAPI()
    let model = AISettingsModel(api: api, fields: AIProfileFields.sample(on: false, consent: nil), isDemo: false)
    #expect(!model.isRunning && model.canChange)
    #expect(await model.setEnabled(true) == nil)
    #expect(model.isDisclosing && model.offersAgree && !model.isSaving)
    #expect(!(await api.calls.contains("updateMe")), "nothing is saved before Agree")
    let saved = try #require(await model.agree())
    #expect(saved.aiEnabled == true && saved.aiConsent?.version == AIDisclosure.current.version)
    #expect(saved.aiConsent?.at == SampleData.now.ISO8601Format(), "the server stamps the time")
    #expect(model.isRunning && model.status == .on && !model.isDisclosing && model.saves == 1)
    #expect(try await api.me().aiFields == model.fields)
  }

  @Test("Not now, or the sheet swiped away: nothing changes and nothing is sent")
  func notNow() async throws {
    let api = MockNettAPI()
    let model = AISettingsModel(api: api, fields: AIProfileFields.sample(on: false, consent: nil), isDemo: false)
    _ = await model.setEnabled(true)
    model.closeDisclosure()
    #expect(model.phase == .idle && !model.isRunning && model.consent == nil)
    #expect(!(await api.calls.contains("updateMe")))
    #expect(await model.agree() == nil, "Agree only from the open disclosure")
  }

  @Test("on but not agreed (people from before the disclosure): the switch shows their setting; Read and agree turns AI on")
  func onButNotAgreed() async throws {
    let api = MockNettAPI()
    let fields = try #require(try await api.me().aiFields)
    #expect(fields.aiEnabled && fields.aiConsent == nil, "the sample starts on, never agreed")
    let model = AISettingsModel(api: api, fields: fields, isDemo: false)
    #expect(model.switchIsOn && !model.isRunning && model.status == .needsAgreement)
    #expect(await model.setEnabled(true) == nil, "already showing on: nothing to save")
    #expect(!(await api.calls.contains("updateMe")))
    model.showDisclosure()
    #expect(model.offersAgree)
    #expect(await model.agree() != nil)
    #expect(model.isRunning)
  }

  @Test(
    "on with any consent, even one this build can't judge: Off can always be sent",
    arguments: [nil, older, AIConsent(version: "2027-01-01", at: "2027-01-01T00:00:00.000Z")] as [AIConsent?])
  func offAlwaysSendable(_ consent: AIConsent?) async throws {
    let api = MockNettAPI()
    let model = AISettingsModel(api: api, fields: AIProfileFields.sample(on: true, consent: consent), isDemo: false)
    #expect(model.switchIsOn && model.canChange)
    let off = try #require(await model.setEnabled(false), "sent at once, no disclosure")
    #expect(off.aiEnabled == false && !model.switchIsOn && !model.isDisclosing)
  }

  @Test("an Agree whose answer was lost but landed: read again, AI runs, the sheet closes, nothing to say")
  func lostAgreeLanded() async throws {
    let api = ScriptedAPI()
    let model = AISettingsModel(api: api, fields: AIProfileFields.sample(on: false, consent: nil), isDemo: false)
    _ = await model.setEnabled(true)
    // The server saved it; the answer never arrived.
    _ = try await api.base.updateMe(ProfilePatch(aiEnabled: true, aiConsent: .init(version: AIDisclosure.current.version)))
    await api.fail("updateMe", with: APIError.offline)
    let fresh = try #require(await model.agree(), "the profile read again, for the shell")
    #expect(fresh.aiEnabled == true && model.isRunning && model.phase == .idle && model.problem == nil)
    #expect(model.saves == 0, "nothing this call saved")
  }

  @Test("an Agree whose answer was lost and that never landed: read again, the sheet stays with the reason")
  func lostAgreeNotLanded() async throws {
    let api = ScriptedAPI()
    let model = AISettingsModel(api: api, fields: AIProfileFields.sample(on: false, consent: nil), isDemo: false)
    _ = await model.setEnabled(true)
    await api.fail("updateMe", with: APIError.offline)
    #expect(await model.agree() != nil, "the profile was read again")
    #expect(!model.isRunning && model.phase == .disclosing && model.problem == APIError.offline.userMessage)
  }

  @Test("a lost answer and a failed read again: as before, with the reason")
  func lostAndUnreadable() async throws {
    let api = ScriptedAPI()
    let model = AISettingsModel(api: api, fields: AIProfileFields.sample(on: true, consent: Self.agreed), isDemo: false)
    await api.fail("updateMe", with: APIError.server("HTTP 502"))
    await api.fail("me", with: APIError.offline)
    #expect(await model.setEnabled(false) == nil)
    #expect(model.switchIsOn && model.phase == .idle && model.problem == APIError.server("HTTP 502").userMessage)
  }

  @Test("a switch-off whose answer was lost but landed shows off, with nothing to say")
  func lostOffLanded() async throws {
    let api = ScriptedAPI()
    let model = AISettingsModel(api: api, fields: AIProfileFields.sample(on: true, consent: Self.agreed), isDemo: false)
    _ = try await api.base.updateMe(ProfilePatch(aiEnabled: false))
    await api.fail("updateMe", with: APIError.serviceUnavailable)
    #expect(await model.setEnabled(false)?.aiEnabled == false)
    #expect(!model.switchIsOn && model.problem == nil)
  }

  @Test("a refusal is not read again: it changed nothing")
  func refusalNotReread() async throws {
    let api = ScriptedAPI()
    let model = AISettingsModel(api: api, fields: AIProfileFields.sample(on: true, consent: Self.agreed), isDemo: false)
    await api.fail("updateMe", with: APIError.invalidInput("No."))
    #expect(await model.setEnabled(false) == nil)
    #expect(model.switchIsOn && model.problem == "No.")
    #expect(!(await api.base.calls.contains("me")), "nothing read again")
  }

  @Test("turning it off saves at once and keeps the agreement; on again needs no disclosure")
  func offThenOn() async throws {
    let (api, fields) = try await agreedMock(on: true)
    let model = AISettingsModel(api: api, fields: fields, isDemo: false)
    #expect(model.isRunning)
    let off = try #require(await model.setEnabled(false))
    #expect(off.aiEnabled == false && off.aiConsent?.version == AIDisclosure.current.version)
    #expect(!model.isRunning && model.status == .off && !model.isDisclosing)
    let on = try #require(await model.setEnabled(true), "agreed already: saved at once")
    #expect(on.aiEnabled == true && model.isRunning && !model.isDisclosing && model.saves == 2)
  }

  @Test("agreed to an older disclosure: turning it on shows the new one first")
  func olderDisclosure() async throws {
    let model = AISettingsModel(
      api: MockNettAPI(), fields: AIProfileFields.sample(on: false, consent: Self.older), isDemo: false)
    #expect(model.needsAgreement)
    #expect(await model.setEnabled(true) == nil)
    #expect(model.isDisclosing && model.offersAgree)
  }

  @Test("once agreed, the disclosure opens to read, without Agree")
  func readOnly() async throws {
    let (api, fields) = try await agreedMock(on: true)
    let model = AISettingsModel(api: api, fields: fields, isDemo: false)
    model.showDisclosure()
    #expect(model.isDisclosing && !model.offersAgree)
    #expect(await model.agree() == nil)
    model.closeDisclosure()
    #expect(model.phase == .idle)
  }

  @Test("the demo: the switch can't move and Agree isn't offered; the disclosure can still be read")
  func demo() async throws {
    let api = MockNettAPI()
    let model = AISettingsModel(api: api, fields: AIProfileFields.sample(on: true, consent: nil), isDemo: true)
    #expect(!model.canChange && model.status == .demo)
    #expect(await model.setEnabled(true) == nil && !model.isDisclosing)
    model.showDisclosure()
    #expect(model.isDisclosing && !model.offersAgree)
    #expect(await model.agree() == nil)
    #expect(!(await api.calls.contains("updateMe")))
  }

  @Test("the demo's switch never shows on, even when the server holds an agreement to this version")
  func demoNeverShowsOn() {
    // The server's updateProfile takes a consent from the demo too (only the app refuses to send
    // one), and the gate answers off for the demo whatever the switch and consent say.
    let model = AISettingsModel(
      api: MockNettAPI(), fields: AIProfileFields.sample(on: true, consent: Self.agreed), isDemo: true)
    #expect(model.status == .demo)
    #expect(!model.isRunning, "AI never runs in the demo, so the switch must not show on")
  }

  @Test("a refused Agree keeps the disclosure open with the reason")
  func refusedAgree() async throws {
    let api = MockNettAPI()
    let model = AISettingsModel(api: api, fields: AIProfileFields.sample(on: false, consent: nil), isDemo: false)
    _ = await model.setEnabled(true)
    let outOfDate = "This explanation of how Nett uses AI is out of date. Show the current one, then try again."
    await api.failNext(with: .invalidInput(outOfDate))
    #expect(await model.agree() != nil, "a refused Agree reads the profile again, for the shell")
    #expect(model.phase == .disclosing && model.problem == outOfDate, "still current here: Agree stays, with the reason")
    #expect(!model.isRunning && model.saves == 0)
    model.closeDisclosure()
    #expect(model.phase == .idle)
  }

  @Test("a switch whose answer was lost and that never landed says why, and shows the server's state")
  func failedSwitch() async throws {
    let (api, fields) = try await agreedMock(on: true)
    let model = AISettingsModel(api: api, fields: fields, isDemo: false)
    await api.failNext(with: .offline)
    let reread = try #require(await model.setEnabled(false), "the profile read again, for the shell")
    #expect(reread.aiEnabled == true && model.isRunning && model.phase == .idle)
    #expect(model.problem == APIError.offline.userMessage && model.saves == 0)
  }

  @Test("while a change saves: no second change, the disclosure can't close, and the shell's profile waits")
  func whileSaving() async throws {
    let api = GatedAPI()
    let model = AISettingsModel(api: api, fields: AIProfileFields.sample(on: false, consent: nil), isDemo: false)
    _ = await model.setEnabled(true)
    await api.hold(.updateMe)
    let agreeing = Task { await model.agree() }
    await api.arrived(.updateMe)
    #expect(model.isAgreeing && model.isDisclosing && model.isSaving && !model.canChange)
    model.closeDisclosure()
    #expect(model.isAgreeing, "the sheet stays until Agree has saved")
    #expect(await model.setEnabled(false) == nil)
    model.replace(with: AIProfileFields.sample(on: true, consent: Self.agreed))
    #expect(!model.isRunning && model.consent == nil, "an older profile never lands mid-change")
    await api.release(.updateMe)
    #expect(await agreeing.value != nil)
    #expect(model.isRunning && model.phase == .idle)
  }

  @Test("the shell's newer profile replaces what is shown")
  func replace() {
    let model = AISettingsModel(api: MockNettAPI(), fields: AIProfileFields.sample(on: false, consent: nil), isDemo: false)
    model.replace(with: AIProfileFields.sample(on: true, consent: Self.agreed))
    #expect(model.isRunning && model.consent == Self.agreed)
  }

  @Test("the demo shows no agreement, whatever the server holds")
  func demoAgreedDay() {
    let dates = SettingsDates(now: SampleData.now, timeZone: TimeZone(identifier: "Asia/Colombo")!)
    let fields = AIProfileFields.sample(on: true, consent: Self.agreed)
    let demo = AISettingsModel(api: MockNettAPI(), fields: fields, isDemo: true)
    #expect(demo.agreedDay(dates: dates) == nil && !demo.switchIsOn, "no agreement and the switch off")
    #expect(AISettingsModel(api: MockNettAPI(), fields: fields, isDemo: false).agreedDay(dates: dates) != nil)
  }

  @Test("when they agreed: the day for the server's current version only, never an older one or an unreadable time")
  func agreedDay() {
    let dates = SettingsDates(now: SampleData.now, timeZone: TimeZone(identifier: "Asia/Colombo")!)
    func day(_ consent: AIConsent?, server: String = AIDisclosure.current.version) -> String? {
      AISettingsModel(api: MockNettAPI(), fields: .sample(on: true, consent: consent, server: server), isDemo: false)
        .agreedDay(dates: dates)
    }
    #expect(day(AIConsent(version: AIDisclosure.current.version, at: SampleData.now.ISO8601Format())) == "today")
    #expect(day(Self.agreed) != nil)
    #expect(day(Self.older) == nil)
    #expect(day(AIConsent(version: AIDisclosure.current.version, at: "soon")) == nil)
    #expect(day(nil) == nil)
    #expect(day(Self.agreed, server: "2027-01-01") == nil, "the server has moved on: that agreement no longer counts")
  }

  // MARK: The server's verdict, and a build whose disclosure is older (D-123)

  @Test("the server moved on to a disclosure this build doesn't have: no Agree, an update is asked for, Off still sends")
  func olderBuild() async throws {
    let api = MockNettAPI()
    await api.setDisclosure(version: "2027-01-01")
    let fields = AIProfileFields.sample(on: false, consent: Self.agreed, server: "2027-01-01")
    let model = AISettingsModel(api: api, fields: fields, isDemo: false)
    #expect(model.needsAgreement && model.needsUpdate && !model.offersAgree && !model.showsCurrentDisclosure)
    #expect(await model.setEnabled(true) == nil)
    #expect(!model.isDisclosing && model.problem == AISettingsModel.updateNeeded)
    let on = AISettingsModel(api: api, fields: .sample(on: true, consent: Self.agreed, server: "2027-01-01"), isDemo: false)
    #expect(on.switchIsOn && !on.isRunning && on.status == .needsAgreement)
    #expect(await on.setEnabled(false)?.aiEnabled == false, "Off always sends")
  }

  @Test("not agreed, on a build with the current text: Agree is offered and no update is asked for")
  func notAgreedCurrentBuild() {
    let model = AISettingsModel(api: MockNettAPI(), fields: .sample(on: true, consent: nil), isDemo: false)
    #expect(model.needsAgreement && model.showsCurrentDisclosure && !model.needsUpdate && model.offersAgree)
  }

  @Test("matching draft text cannot send agreement, and Off remains available")
  func draftCannotBeAgreed() async throws {
    let approved = AIDisclosure.current
    let draft = AIDisclosure(
      version: approved.version, approved: false, title: approved.title, intro: approved.intro,
      sentHeading: approved.sentHeading, sent: approved.sent, neverSentHeading: approved.neverSentHeading,
      neverSent: approved.neverSent, control: approved.control)
    let api = MockNettAPI()
    let fields = try #require(try await api.me().aiFields)
    let model = AISettingsModel(api: api, fields: fields, isDemo: false, disclosure: draft)
    #expect(model.showsCurrentDisclosure && !model.offersAgree)
    model.showDisclosure()
    #expect(await model.agree() == nil)
    #expect(try await api.me().aiConsent == nil)
    model.closeDisclosure()
    #expect(await model.setEnabled(false)?.aiEnabled == false)
    #expect(await model.setEnabled(true) == nil)
    #expect(!model.isDisclosing)
    #expect(try await api.me().aiEnabled == false)
  }

  @Test("a lost Agree that never landed, from on-but-not-agreed: read again, the reason stays, the sheet stays")
  func lostAgreeFromOnNotLanded() async throws {
    let api = ScriptedAPI()
    let fields = try #require(try await api.base.me().aiFields)
    #expect(fields.aiEnabled && !fields.aiConsented, "on, not agreed")
    let model = AISettingsModel(api: api, fields: fields, isDemo: false)
    model.showDisclosure()
    await api.fail("updateMe", with: APIError.offline)
    #expect(await model.agree() != nil)
    #expect(model.problem == APIError.offline.userMessage, "the switch matches, but the agreement didn't land")
    #expect(model.phase == .disclosing && !model.isRunning)
  }

  @Test("agreed on the server, on an older build: AI runs, and no update is asked for")
  func agreedOnOlderBuild() {
    let fields = AIProfileFields.sample(on: true, consent: nil, consented: true, server: "2027-01-01")
    let model = AISettingsModel(api: MockNettAPI(), fields: fields, isDemo: false)
    #expect(model.isRunning && model.status == .on && !model.needsUpdate && !model.offersAgree)
  }

  @Test("agreed is the server's verdict: no consent can count, and an agreement this build would call current may not")
  func serverVerdict() {
    let counted = AISettingsModel(api: MockNettAPI(), fields: .sample(on: true, consent: nil, consented: true), isDemo: false)
    #expect(counted.isRunning && counted.status == .on && !counted.offersAgree)
    let notCounted = AISettingsModel(
      api: MockNettAPI(), fields: .sample(on: true, consent: Self.agreed, consented: false), isDemo: false)
    #expect(!notCounted.isRunning && notCounted.status == .needsAgreement && notCounted.offersAgree)
  }

  // MARK: The server's state, learned while the screen is open

  @Test("an Agree refused because the server moved on: the screen learns it, and Agree isn't offered again")
  func agreeRefusedOutOfDate() async throws {
    let api = MockNettAPI()
    let model = AISettingsModel(api: api, fields: AIProfileFields.sample(on: false, consent: nil), isDemo: false)
    // The profile was read before the server's disclosure changed.
    await api.setDisclosure(version: "2027-01-01")
    _ = await model.setEnabled(true)
    #expect(model.isDisclosing && model.offersAgree, "the screen still holds the older profile")
    _ = await model.agree()
    #expect(
      !model.offersAgree && model.needsUpdate,
      "this build can't show the current text: it asks for an update instead of offering a refused Agree again")
  }

  @Test("a newer profile that lands while the disclosure is open to read is shown once it closes")
  func replaceWhileReading() {
    let model = AISettingsModel(api: MockNettAPI(), fields: AIProfileFields.sample(on: true, consent: nil), isDemo: false)
    model.showDisclosure()
    #expect(model.isDisclosing && model.offersAgree)
    // Agreed on another device; a pull to refresh started before the sheet opened lands now.
    let agreedElsewhere = AIProfileFields.sample(on: true, consent: Self.agreed)
    model.replace(with: agreedElsewhere)
    model.closeDisclosure()
    #expect(model.fields == agreedElsewhere && model.isRunning, "AI runs, and the screen says so")
  }
}
