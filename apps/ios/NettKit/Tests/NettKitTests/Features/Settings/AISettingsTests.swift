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
    #expect(AISettingsModel.status(AIProfileFields(aiEnabled: on, aiConsent: consent), isDemo: isDemo) == expected)
  }

  @Test("turning it on without agreement shows the disclosure and saves nothing until Agree")
  func onShowsDisclosure() async throws {
    let api = MockNettAPI()
    let model = AISettingsModel(api: api, fields: AIProfileFields(aiEnabled: false, aiConsent: nil), isDemo: false)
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
    let model = AISettingsModel(api: api, fields: AIProfileFields(aiEnabled: false, aiConsent: nil), isDemo: false)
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
    let model = AISettingsModel(api: api, fields: AIProfileFields(aiEnabled: true, aiConsent: consent), isDemo: false)
    #expect(model.switchIsOn && model.canChange)
    let off = try #require(await model.setEnabled(false), "sent at once, no disclosure")
    #expect(off.aiEnabled == false && !model.switchIsOn && !model.isDisclosing)
  }

  @Test("an Agree whose answer was lost but landed: read again, AI runs, the sheet closes, nothing to say")
  func lostAgreeLanded() async throws {
    let api = ScriptedAPI()
    let model = AISettingsModel(api: api, fields: AIProfileFields(aiEnabled: false, aiConsent: nil), isDemo: false)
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
    let model = AISettingsModel(api: api, fields: AIProfileFields(aiEnabled: false, aiConsent: nil), isDemo: false)
    _ = await model.setEnabled(true)
    await api.fail("updateMe", with: APIError.offline)
    #expect(await model.agree() != nil, "the profile was read again")
    #expect(!model.isRunning && model.phase == .disclosing && model.problem == APIError.offline.userMessage)
  }

  @Test("a lost answer and a failed read again: as before, with the reason")
  func lostAndUnreadable() async throws {
    let api = ScriptedAPI()
    let model = AISettingsModel(api: api, fields: AIProfileFields(aiEnabled: true, aiConsent: Self.agreed), isDemo: false)
    await api.fail("updateMe", with: APIError.server("HTTP 502"))
    await api.fail("me", with: APIError.offline)
    #expect(await model.setEnabled(false) == nil)
    #expect(model.switchIsOn && model.phase == .idle && model.problem == APIError.server("HTTP 502").userMessage)
  }

  @Test("a switch-off whose answer was lost but landed shows off, with nothing to say")
  func lostOffLanded() async throws {
    let api = ScriptedAPI()
    let model = AISettingsModel(api: api, fields: AIProfileFields(aiEnabled: true, aiConsent: Self.agreed), isDemo: false)
    _ = try await api.base.updateMe(ProfilePatch(aiEnabled: false))
    await api.fail("updateMe", with: APIError.serviceUnavailable)
    #expect(await model.setEnabled(false)?.aiEnabled == false)
    #expect(!model.switchIsOn && model.problem == nil)
  }

  @Test("a refusal is not read again: it changed nothing")
  func refusalNotReread() async throws {
    let api = ScriptedAPI()
    let model = AISettingsModel(api: api, fields: AIProfileFields(aiEnabled: true, aiConsent: Self.agreed), isDemo: false)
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
      api: MockNettAPI(), fields: AIProfileFields(aiEnabled: false, aiConsent: Self.older), isDemo: false)
    #expect(model.needsDisclosure)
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
    let model = AISettingsModel(api: api, fields: AIProfileFields(aiEnabled: true, aiConsent: nil), isDemo: true)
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
      api: MockNettAPI(), fields: AIProfileFields(aiEnabled: true, aiConsent: Self.agreed), isDemo: true)
    #expect(model.status == .demo)
    #expect(!model.isRunning, "AI never runs in the demo, so the switch must not show on")
  }

  @Test("a refused Agree keeps the disclosure open with the reason")
  func refusedAgree() async throws {
    let api = MockNettAPI()
    let model = AISettingsModel(api: api, fields: AIProfileFields(aiEnabled: false, aiConsent: nil), isDemo: false)
    _ = await model.setEnabled(true)
    let outOfDate = "This explanation of how Nett uses AI is out of date. Show the current one, then try again."
    await api.failNext(with: .invalidInput(outOfDate))
    #expect(await model.agree() == nil)
    #expect(model.phase == .disclosing && model.problem == outOfDate)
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
    let model = AISettingsModel(api: api, fields: AIProfileFields(aiEnabled: false, aiConsent: nil), isDemo: false)
    _ = await model.setEnabled(true)
    await api.hold(.updateMe)
    let agreeing = Task { await model.agree() }
    await api.arrived(.updateMe)
    #expect(model.isAgreeing && model.isDisclosing && model.isSaving && !model.canChange)
    model.closeDisclosure()
    #expect(model.isAgreeing, "the sheet stays until Agree has saved")
    #expect(await model.setEnabled(false) == nil)
    model.replace(with: AIProfileFields(aiEnabled: true, aiConsent: Self.agreed))
    #expect(!model.isRunning && model.consent == nil, "an older profile never lands mid-change")
    await api.release(.updateMe)
    #expect(await agreeing.value != nil)
    #expect(model.isRunning && model.phase == .idle)
  }

  @Test("the shell's newer profile replaces what is shown")
  func replace() {
    let model = AISettingsModel(api: MockNettAPI(), fields: AIProfileFields(aiEnabled: false, aiConsent: nil), isDemo: false)
    model.replace(with: AIProfileFields(aiEnabled: true, aiConsent: Self.agreed))
    #expect(model.isRunning && model.consent == Self.agreed)
  }

  @Test("the demo shows no agreement, whatever the server holds")
  func demoAgreedDay() {
    let dates = SettingsDates(now: SampleData.now, timeZone: TimeZone(identifier: "Asia/Colombo")!)
    let fields = AIProfileFields(aiEnabled: true, aiConsent: Self.agreed)
    let demo = AISettingsModel(api: MockNettAPI(), fields: fields, isDemo: true)
    #expect(demo.agreedDay(dates: dates) == nil && !demo.switchIsOn, "no agreement and the switch off")
    #expect(AISettingsModel(api: MockNettAPI(), fields: fields, isDemo: false).agreedDay(dates: dates) != nil)
  }

  @Test("when they agreed: the day for the current version only, never for an older one or an unreadable time")
  func agreedDay() {
    let dates = SettingsDates(now: SampleData.now, timeZone: TimeZone(identifier: "Asia/Colombo")!)
    let today = AIConsent(version: AIDisclosure.current.version, at: SampleData.now.ISO8601Format())
    #expect(AISettingsModel.agreedDay(today, dates: dates) == "today")
    #expect(AISettingsModel.agreedDay(Self.agreed, dates: dates) != nil)
    #expect(AISettingsModel.agreedDay(Self.older, dates: dates) == nil)
    #expect(AISettingsModel.agreedDay(AIConsent(version: AIDisclosure.current.version, at: "soon"), dates: dates) == nil)
    #expect(AISettingsModel.agreedDay(nil, dates: dates) == nil)
  }
}
