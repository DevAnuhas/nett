import Foundation
import Testing

@testable import NettKit

@Suite("Text capture: the Settings screen")
@MainActor
struct TextCaptureModelTests {
  let clock = TestClock(SampleData.now)

  struct Harness {
    let model: TextCaptureModel
    let api: MockNettAPI
    let store: DeviceTokenStore
    let preferences: Preferences
    let ingest: RecordingTransport
    let setup: TextCaptureSetup
  }

  func harness(_ ingestReplies: [RecordingTransport.Reply] = [], isDemo: Bool = false) -> Harness {
    let api = MockNettAPI(now: clock.date)
    let store = Shell.deviceStore()
    let preferences = Preferences.inMemory()
    let setup = TextCaptureSetup(
      registrar: Shell.registrar(api: api, store: store), preferences: preferences, deviceName: "iPhone 14 Pro")
    let (gate, transport) = Shell.ingest(ingestReplies, clock: clock)
    let model = TextCaptureModel(
      api: api, setup: setup, deviceStore: store, gate: gate, userId: Shell.userId, isDemo: isDemo, now: clock.now)
    return Harness(model: model, api: api, store: store, preferences: preferences, ingest: transport, setup: setup)
  }

  @Test("no device here: off, with Start saving texts")
  func off() async {
    let h = harness()
    await h.model.load()
    #expect(h.model.status == .off(stoppedHere: false))
    #expect(h.model.summary == "Off")
  }

  @Test("Start saving texts makes the device and shows its row")
  func start() async throws {
    let h = harness()
    await h.model.start()
    guard case .connected(let device) = h.model.status else {
      Issue.record("expected connected, got \(h.model.status)")
      return
    }
    #expect(device.name == "iPhone 14 Pro")
    #expect(h.model.summary == "On")
    #expect(try h.store.load()?.deviceId == device.id)
    #expect(h.model.successes == 1)
  }

  @Test("missing or failed Bank SMS health leaves this iPhone's capture controls usable")
  func healthDoesNotBlockDeviceSetup() async throws {
    let api = GatedAPI()
    let store = Shell.deviceStore()
    let preferences = Preferences.inMemory()
    let setup = TextCaptureSetup(
      registrar: Shell.registrar(api: api.mock, store: store), preferences: preferences, deviceName: "Test iPhone")
    let (ingest, _) = Shell.ingest([], clock: clock)
    let model = TextCaptureModel(
      api: api, setup: setup, deviceStore: store, gate: ingest, userId: Shell.userId, isDemo: false)

    await api.fail(.bankSMSCapture, with: .notFound("No such route"))
    await model.start()
    #expect(model.isConnected)
    #expect(model.bankSMSHealth == nil)
    await model.load()
    let health = try #require(model.bankSMSHealth)
    #expect(health.devices.first?.status == .awaitingFirstCapture)
    await api.fail(.bankSMSCapture, with: .offline)
    await model.load()
    #expect(model.isConnected && model.bankSMSHealth == health && model.bankSMSRefreshFailed)
  }

  @Test("Test it: the test alert with the device token; Connected · just now, then minutes")
  func test() async throws {
    let h = harness([.json(202, #"{"status":"test"}"#)])
    await h.model.start()
    await h.model.runTest()
    #expect(h.model.test == .passed(at: clock.date))
    #expect(h.model.testLine(at: clock.date) == "Connected · just now")
    #expect(h.model.testLine(at: clock.date + 180) == "Connected · 3 minutes ago")
    let request = try #require(h.ingest.requests.first)
    #expect(request.header("Authorization") == "Bearer \(try #require(try h.store.load()).token)")
    #expect((KitJSON.object(request.httpBody)?["text"] as? String) == SMSPatterns.testAlert)
  }

  @Test("Test it without a device says capture is off; a revoked token says reconnect")
  func testFailures() async {
    let none = harness()
    await none.model.runTest()
    #expect(none.model.test == .failed(SaveTextResult.notConnected.message))
    #expect(none.ingest.requests.isEmpty)

    let revoked = harness([.json(401, "{}")])
    await revoked.model.start()
    await revoked.model.runTest()
    #expect(revoked.model.test == .failed("This iPhone is no longer connected. Open Nett to reconnect."))
  }

  @Test("Stop saving texts revokes, forgets the token, and is remembered so nothing recreates it")
  func stop() async throws {
    let h = harness()
    await h.model.start()
    guard case .connected(let device) = h.model.status else { return }
    #expect(await h.model.stop())
    #expect(h.model.status == .off(stoppedHere: true))
    #expect(try h.store.load() == nil)
    #expect(h.setup.isStopped(userId: Shell.userId))
    #expect(try await h.api.devices().first { $0.id == device.id }?.revokedAt != nil)
    #expect(await h.setup.ensureIfWanted(userId: Shell.userId, isDemo: false) == nil)
    await h.model.start()
    #expect(h.model.isConnected, "starting again is the owner's choice")
    #expect(!h.setup.isStopped(userId: Shell.userId))
  }

  @Test("Stop reconciles Bank SMS health before a late read, even if the refresh fails", arguments: [false, true])
  func stopReconcilesHealth(refreshFails: Bool) async throws {
    let (_, sessions, _, _) = Shell.auth([], clock: clock)
    let api = GatedAPI()
    let store = Shell.deviceStore()
    let setup = TextCaptureSetup(
      registrar: Shell.registrar(api: api.mock, store: store, sessions: sessions),
      preferences: .inMemory(), deviceName: "Test iPhone")
    let (ingest, _) = Shell.ingest([], clock: clock)
    let model = TextCaptureModel(
      api: api, setup: setup, deviceStore: store, gate: ingest, userId: Shell.userId, isDemo: false, sessions: sessions)
    await model.start()
    let device = try #require(model.bankSMSHealth?.devices.first)
    #expect(device.status == .awaitingFirstCapture)

    await api.hold(.bankSMSCapture)
    let beforeStop = Task { await model.load() }
    await api.arrived(.bankSMSCapture)
    if refreshFails { await api.fail(.bankSMSCapture, with: .offline) }
    #expect(await model.stop())
    #expect(model.status == .off(stoppedHere: true))
    #expect(model.bankSMSHealth?.devices.first { $0.id == device.id }?.status == .revoked)
    #expect(model.bankSMSRefreshFailed == refreshFails)

    await api.release(.bankSMSCapture)
    await beforeStop.value
    #expect(model.bankSMSHealth?.devices.first { $0.id == device.id }?.status == .revoked)
    #expect(model.bankSMSRefreshFailed == refreshFails)
  }

  @Test("a replacement can be stopped while the previous Stop refresh is pending")
  func stopReplacementDuringHealthRefresh() async throws {
    let (_, sessions, _, _) = Shell.auth([], clock: clock)
    let api = GatedAPI()
    let store = Shell.deviceStore()
    let setup = TextCaptureSetup(
      registrar: Shell.registrar(api: api.mock, store: store, sessions: sessions),
      preferences: .inMemory(), deviceName: "Test iPhone")
    let (ingest, _) = Shell.ingest([], clock: clock)
    let model = TextCaptureModel(
      api: api, setup: setup, deviceStore: store, gate: ingest, userId: Shell.userId, isDemo: false, sessions: sessions)
    await model.start()
    let first = try #require(model.bankSMSHealth?.devices.first?.id)

    await api.hold(.bankSMSCapture)
    let firstStop = Task { await model.stop() }
    await api.arrived(.bankSMSCapture)
    #expect(model.status == .off(stoppedHere: true) && !model.isStopping)

    await model.start()
    let replacement = (try? store.load())?.deviceId
    let secondStopped = await model.stop()
    await api.release(.bankSMSCapture)
    #expect(await firstStop.value)

    let second = try #require(replacement)
    #expect(first != second)
    #expect(secondStopped && model.status == .off(stoppedHere: true))
    #expect(model.bankSMSHealth?.devices.first { $0.id == second }?.status == .revoked)
    #expect(try store.load() == nil)
  }

  @Test("stopping offline keeps it on and says why")
  func stopOffline() async throws {
    let h = harness()
    await h.model.start()
    await h.api.failNext(with: .offline)
    #expect(!(await h.model.stop()))
    #expect(h.model.isConnected)
    #expect(h.model.actionError == APIError.offline.userMessage)
    #expect(try h.store.load() != nil)
  }

  @Test("a late stop preserves the replacement device and a deleted account's removed preference")
  func lateStopAfterDeletion() async throws {
    let (_, sessions, _, _) = Shell.auth([], clock: clock)
    let api = GatedAPI()
    let store = Shell.deviceStore()
    let preferences = Preferences.inMemory()
    let setup = TextCaptureSetup(
      registrar: Shell.registrar(api: api.mock, store: store, sessions: sessions),
      preferences: preferences, deviceName: "iPhone")
    let (ingest, _) = Shell.ingest([], clock: clock)
    let model = TextCaptureModel(
      api: api, setup: setup, deviceStore: store, gate: ingest, userId: Shell.userId, isDemo: false)
    await model.start()
    try #require(model.isConnected)
    await api.hold(.revokeDevice)
    let stopping = Task { await model.stop() }
    await api.arrived(.revokeDevice)

    await sessions.markAccountDeleted(Shell.userId)
    await sessions.signOutLocally()
    try await sessions.signIn(Shell.session(userId: Shell.otherUser, clock: clock))
    let device = StoredDevice(deviceId: "new", token: Shell.usableToken("z"), userId: Shell.otherUser, name: "iPhone")
    try store.save(device)
    await api.release(.revokeDevice)
    #expect(!(await stopping.value))
    #expect(try store.load() == device)
    #expect(!setup.isStopped(userId: Shell.userId))
  }

  @Test("a new Start supersedes the pending Stop even while the Keychain item is empty")
  func restartWhileStopReplyIsPending() async throws {
    let (_, sessions, _, _) = Shell.auth([], clock: clock)
    let api = GatedAPI()
    let store = Shell.deviceStore()
    let preferences = Preferences.inMemory()
    let creating = TestGate()
    let allowCreation = TestGate()
    let creates = Counter()
    let registrar = Shell.registrar(api: api.mock, store: store, sessions: sessions, beforeCreate: {
      if creates.next() == 2 {
        await creating.open()
        await allowCreation.wait()
      }
    })
    let setup = TextCaptureSetup(registrar: registrar, preferences: preferences, deviceName: "iPhone")
    let (ingest, _) = Shell.ingest([], clock: clock)
    let first = TextCaptureModel(
      api: api, setup: setup, deviceStore: store, gate: ingest, userId: Shell.userId, isDemo: false)
    await first.start()
    let original = try #require(try store.load())
    await api.hold(.revokeDevice)
    let stop = Task { await first.stop() }
    await api.arrived(.revokeDevice)

    let next = TextCaptureModel(
      api: api, setup: setup, deviceStore: store, gate: ingest, userId: Shell.userId, isDemo: false)
    let start = Task { await next.start() }
    await creating.wait()
    #expect(try store.load() == nil)
    await api.release(.revokeDevice)
    #expect(!(await stop.value))
    await allowCreation.open()
    await start.value

    #expect(next.isConnected)
    #expect(try store.load()?.deviceId != original.deviceId)
    #expect(!setup.isStopped(userId: Shell.userId))
  }

  @Test("Start replaces the old device while a pending Stop has yet to revoke it")
  func restartBeforeStopRevokesDevice() async throws {
    let api = GatedAPI()
    let store = Shell.deviceStore()
    let setup = TextCaptureSetup(
      registrar: Shell.registrar(api: api.mock, store: store),
      preferences: .inMemory(), deviceName: "iPhone")
    let (ingest, _) = Shell.ingest([], clock: clock)
    let first = TextCaptureModel(
      api: api, setup: setup, deviceStore: store, gate: ingest, userId: Shell.userId, isDemo: false)
    let next = TextCaptureModel(
      api: api, setup: setup, deviceStore: store, gate: ingest, userId: Shell.userId, isDemo: false)
    await next.load()
    await first.start()
    let original = try #require(try store.load())

    await api.hold(.beforeRevokeDevice)
    let stopping = Task { await first.stop() }
    await api.arrived(.beforeRevokeDevice)
    await next.start()
    await api.release(.beforeRevokeDevice)

    #expect(!(await stopping.value))
    await next.load()
    #expect(next.isConnected)
    #expect(try store.load()?.deviceId != original.deviceId)
    #expect(!setup.isStopped(userId: Shell.userId))
  }

  @Test("capture cannot reuse a device being revoked by a previous sign-in to the same account", arguments: [false, true])
  func pendingStopDuringSameAccountSignIn(automatic: Bool) async throws {
    let (_, sessions, _, _) = Shell.auth([.json(400, #"{"error":"invalid_grant"}"#)], clock: clock)
    let api = GatedAPI()
    let store = Shell.deviceStore()
    let setup = TextCaptureSetup(
      registrar: Shell.registrar(api: api.mock, store: store, sessions: sessions),
      preferences: .inMemory(), deviceName: "iPhone")
    let (ingest, _) = Shell.ingest([], clock: clock)
    let first = TextCaptureModel(
      api: api, setup: setup, deviceStore: store, gate: ingest, userId: Shell.userId, isDemo: false)
    await first.start()
    let original = try #require(try store.load())
    let firstSession = await sessions.identity

    await api.hold(.beforeRevokeDevice)
    let stopping = Task { await first.stop() }
    await api.arrived(.beforeRevokeDevice)
    await #expect(throws: AuthError.sessionExpired) { _ = try await sessions.forceRefresh() }
    let stateAfterRefusal = await sessions.state
    let tokenAfterRefusal = try? store.load()
    try await sessions.signIn(Shell.session(userId: Shell.userId, clock: clock))
    let nextSession = await sessions.identity
    let replacement: StoredDevice? = if automatic {
      await setup.ensureIfWanted(userId: Shell.userId, isDemo: false)
    } else {
      try? await setup.start(userId: Shell.userId)
    }
    await api.release(.beforeRevokeDevice)

    #expect(stateAfterRefusal == .signedOut)
    #expect(tokenAfterRefusal?.deviceId == original.deviceId)
    #expect(tokenAfterRefusal?.token == original.token)
    #expect(firstSession?.userId == nextSession?.userId && firstSession != nextSession)
    #expect(!(await stopping.value))
    let current = try #require(replacement)
    #expect(current.deviceId != original.deviceId)
    #expect(try store.load() == current)
    let devices = try await api.devices()
    #expect(devices.contains { $0.id == current.deviceId && $0.revokedAt == nil })
    #expect(!setup.isStopped(userId: Shell.userId))
  }

  @Test("a lost Stop reply cannot make a retiring device reusable", arguments: [false, true])
  func lostStopResponseDuringSameAccountSignIn(automatic: Bool) async throws {
    let (_, sessions, _, _) = Shell.auth([.json(400, #"{"error":"invalid_grant"}"#)], clock: clock)
    let api = GatedAPI()
    let store = Shell.deviceStore()
    let preferences = Preferences.inMemory()
    let setup = TextCaptureSetup(
      registrar: Shell.registrar(api: api.mock, store: store, sessions: sessions),
      preferences: preferences, deviceName: "iPhone")
    let (ingest, _) = Shell.ingest([], clock: clock)
    let first = TextCaptureModel(
      api: api, setup: setup, deviceStore: store, gate: ingest, userId: Shell.userId, isDemo: false)
    await first.start()
    let original = try #require(try store.load())

    await api.hold(.beforeRevokeDevice)
    let stopping = Task { await first.stop() }
    await api.arrived(.beforeRevokeDevice)
    await #expect(throws: AuthError.sessionExpired) { _ = try await sessions.forceRefresh() }
    await api.fail(.beforeRevokeDevice, with: .offline)
    await api.release(.beforeRevokeDevice)
    #expect(!(await stopping.value))
    #expect(try store.load()?.token == original.token)

    try await sessions.signIn(Shell.session(userId: Shell.userId, clock: clock))
    // Reopening the registrar also covers loss of the app's in-memory Stop state.
    let reopened = TextCaptureSetup(
      registrar: Shell.registrar(api: api.mock, store: store, sessions: sessions),
      preferences: preferences, deviceName: "iPhone")
    let replacement: StoredDevice?
    if automatic {
      replacement = await reopened.ensureIfWanted(userId: Shell.userId, isDemo: false)
    } else {
      replacement = try await reopened.start(userId: Shell.userId)
    }
    // The server finishes the old DELETE after the client lost its reply.
    try await api.mock.revokeDevice(id: original.deviceId)
    let current = try #require(replacement)
    #expect(current.deviceId != original.deviceId)
    #expect(try store.load() == current)
    let devices = try await api.devices()
    #expect(devices.contains { $0.id == current.deviceId && $0.revokedAt == nil })
    #expect(!reopened.isStopped(userId: Shell.userId))
  }

  @Test("a second Stop failure cannot discard the first Stop's successful reply")
  func repeatStopFailure() async throws {
    let api = GatedAPI()
    let store = Shell.deviceStore()
    let setup = TextCaptureSetup(
      registrar: Shell.registrar(api: api.mock, store: store),
      preferences: .inMemory(), deviceName: "iPhone")
    let (ingest, _) = Shell.ingest([], clock: clock)
    let first = TextCaptureModel(
      api: api, setup: setup, deviceStore: store, gate: ingest, userId: Shell.userId, isDemo: false)
    let second = TextCaptureModel(
      api: api, setup: setup, deviceStore: store, gate: ingest, userId: Shell.userId, isDemo: false)
    await first.start()
    await second.load()
    try #require(second.isConnected)

    await api.hold(.revokeDevice)
    let stopping = Task { await first.stop() }
    await api.arrived(.revokeDevice)
    await api.fail(.revokeDevice, with: .offline)
    let repeated = await second.stop()
    await api.release(.revokeDevice)

    #expect(!repeated)
    #expect(await stopping.value)
    #expect(try store.load() == nil)
    #expect(setup.isStopped(userId: Shell.userId))
  }

  @Test("automatic setup cannot replace a device while a user Stop is pending")
  func automaticSetupDuringStop() async throws {
    let api = GatedAPI()
    let existing = Set(try await api.devices().map(\.id))
    let store = Shell.deviceStore()
    let setup = TextCaptureSetup(
      registrar: Shell.registrar(api: api.mock, store: store),
      preferences: .inMemory(), deviceName: "iPhone")
    let (ingest, _) = Shell.ingest([], clock: clock)
    let model = TextCaptureModel(
      api: api, setup: setup, deviceStore: store, gate: ingest, userId: Shell.userId, isDemo: false)
    await model.start()
    try #require(model.isConnected)

    await api.hold(.revokeDevice)
    let stopping = Task { await model.stop() }
    await api.arrived(.revokeDevice)
    let automatic = await setup.ensureIfWanted(userId: Shell.userId, isDemo: false)
    await api.release(.revokeDevice)

    #expect(automatic == nil)
    #expect(await stopping.value)
    #expect(try store.load() == nil)
    #expect(setup.isStopped(userId: Shell.userId))
    let added = try await api.devices().filter { !existing.contains($0.id) }
    #expect(added.count == 1 && added.first?.revokedAt != nil)
  }

  @Test("a device revoked elsewhere, or another account's item, reads as off")
  func elsewhere() async throws {
    let h = harness()
    await h.model.start()
    guard case .connected(let device) = h.model.status else { return }
    try await h.api.revokeDevice(id: device.id)
    await h.model.load()
    #expect(h.model.status == .off(stoppedHere: false))

    let other = harness()
    try other.store.save(StoredDevice(deviceId: "x", token: Shell.usableToken(), userId: Shell.otherUser, name: "iPhone"))
    await other.model.load()
    #expect(other.model.status == .off(stoppedHere: false))
  }

  @Test("the demo has no text capture")
  func demo() async {
    let h = harness(isDemo: true)
    await h.model.load()
    #expect(h.model.status == .demo)
    await h.model.start()
    #expect(!(await h.api.calls.contains("createDevice")))
  }

  @Test("the device row's words")
  func words() {
    let dates = SettingsDates(now: SampleData.now, timeZone: TimeZone(identifier: "UTC")!)
    let device = DeviceView(id: "d", name: "iPhone 14 Pro", tokenPrefix: "nett_dv", createdAt: SampleData.now, smsCount: 1)
    #expect(TextCaptureModel.lastHeard(device, dates: dates) == "No texts yet")
    #expect(TextCaptureModel.textsSaved(device) == "1 text saved")
    var heard = device
    heard.lastUsedAt = SampleData.now - 60
    heard.smsCount = 1234
    #expect(TextCaptureModel.lastHeard(heard, dates: dates).hasPrefix("Last heard today, "))
    #expect(TextCaptureModel.textsSaved(heard) == "1,234 texts saved")
  }
}

@Suite("Text capture: Save to Nett")
struct SaveToNettTests {
  let clock = TestClock()
  static let alert = "Dear Cardholder, Purchase at SAMPLE CAFE for LKR 850.00 on 01/12/26 09:15 AM has been authorised on your debit card ending #1234."

  func runner(_ replies: [RecordingTransport.Reply], device: StoredDevice? = nil, locked: Bool = false) throws -> (
    SaveToNettRunner, RecordingTransport
  ) {
    let keychain = InMemoryKeychain()
    if let device { try DeviceTokenStore(keychain: keychain).save(device) }
    let store = DeviceTokenStore(keychain: locked ? LockedKeychain() : keychain)
    let (gate, transport) = Shell.ingest(replies, clock: clock)
    return (SaveToNettRunner(gate: gate, deviceStore: store), transport)
  }

  let device = StoredDevice(deviceId: "d", token: Shell.usableToken(), userId: Shell.userId, name: "iPhone")

  @Test("a bank alert is sent with the device token and the sender")
  func sends() async throws {
    let (runner, transport) = try runner([.json(202, #"{"status":"accepted"}"#)], device: device)
    let outcome = await runner.run(message: Self.alert, sender: "SAMPLEBANK")
    #expect(outcome == .result(.sent(.accepted)))
    #expect(outcome.message == "Saved to Nett")
    #expect(outcome.isSuccess)
    let body = try #require(KitJSON.object(transport.requests.first?.httpBody))
    #expect(body["sender"] as? String == "SAMPLEBANK")
    #expect(transport.requests.first?.header("Authorization") == "Bearer \(Shell.usableToken())")
  }

  @Test("one-time codes and personal texts never leave the phone, connected or not")
  func filtered() async throws {
    let (runner, transport) = try runner([], device: device)
    #expect(await runner.run(message: "Your OTP is 000000. Do not share it.", sender: nil) == .result(.oneTimeCode))
    #expect(await runner.run(message: "See you at lunch tomorrow?", sender: "Ama") == .result(.notBankAlert))
    let (locked, lockedTransport) = try self.runner([], device: device, locked: true)
    #expect(await locked.run(message: "Your OTP is 000000.", sender: nil) == .result(.oneTimeCode))
    #expect(transport.requests.isEmpty)
    #expect(lockedTransport.requests.isEmpty)
  }

  @Test("no device: says capture is off; an unreadable Keychain says unlock first")
  func noToken() async throws {
    let (runner, _) = try runner([])
    #expect(await runner.run(message: Self.alert, sender: nil) == .result(.notConnected))
    let (locked, transport) = try self.runner([], device: device, locked: true)
    let outcome = await locked.run(message: Self.alert, sender: nil)
    #expect(outcome == .keychainLocked)
    #expect(outcome.message.contains("Unlock this iPhone"))
    #expect(transport.requests.isEmpty)
  }

  @Test("the §5 dialogs for refusals")
  func dialogs() async throws {
    let (revoked, _) = try runner([.json(401, "{}")], device: device)
    #expect(await revoked.run(message: Self.alert, sender: nil).message == "This iPhone is no longer connected. Open Nett to reconnect.")
    let (limited, _) = try runner([.json(429, "{}")], device: device)
    #expect(await limited.run(message: Self.alert, sender: nil).message == "Too many texts at once, try later")
    #expect(SaveToNettOutcome.result(.notBankAlert).message == "Not a bank alert, nothing sent")
    #expect(SaveToNettOutcome.result(.oneTimeCode).message == "One-time code, nothing sent")
  }

  @Test("a build without its configuration cannot make a runner")
  func live() {
    #expect(SaveToNettRunner.live(bundle: Bundle(for: BundleMarker.self)) == nil)
  }
}

private final class BundleMarker {}

/// A Keychain before the first unlock: every read is refused.
private struct LockedKeychain: KeychainStore {
  func data(for account: String) throws(KeychainError) -> Data? { throw .interactionNotAllowed }
  func set(_ data: Data, for account: String) throws(KeychainError) { throw .interactionNotAllowed }
  func remove(_ account: String) throws(KeychainError) { throw .interactionNotAllowed }
}

@Suite("Text capture: the automation guide")
struct AutomationGuideTests {
  @Test("iOS 27: Library → Nett → Edit → › → switches → Allow Running When Locked → back")
  func iOS27() {
    #expect(AutomationGuide.iOS27.map(\.sketch) == [.library, .trigger, .switches, .locked, .back])
    let text = AutomationGuide.iOS27.map(\.text).joined(separator: " ")
    for words in [
      "**Library**", "**Nett**", "**Edit**", "**›**", "**Automation** on", "**Confirm Before Run** off",
      "**Allow Running When Locked**", "Tap back.",
    ] {
      #expect(text.contains(words), "\(words)")
    }
  }

  @Test("iOS 26 ends on the Save to Nett action bound to the message")
  func iOS26() {
    #expect(AutomationGuide.iOS26.last?.text.contains("**Save to Nett**") == true)
    #expect(AutomationGuide.iOS26.last?.text.contains("**Shortcut Input** › **Content**") == true)
  }

  @Test("the duplicate warning names the web's Shortcut; the shortcut is served by the web")
  func warning() {
    #expect(
      AutomationGuide.duplicateWarning
        == "Already using the Nett Shortcut from the web? Turn its automation off, or every alert is sent twice.")
    #expect(
      AutomationGuide.shortcutURL(webURL: URL(string: "https://nett-ledger.vercel.app")!).absoluteString
        == "https://nett-ledger.vercel.app/shortcuts/nett-app-automation.shortcut")
    #expect(Set(AutomationGuide.iOS27.map(\.id)).count == AutomationGuide.iOS27.count)
  }
}
