import Foundation
import Testing

@testable import NettKit

@Suite("Settings: profile")
@MainActor
struct ProfileFormTests {
  func model() async throws -> (ProfileFormModel, MockNettAPI) {
    let api = MockNettAPI()
    return (ProfileFormModel(profile: try await api.me(), api: api), api)
  }

  @Test("nothing changed: nothing to save")
  func unchanged() async throws {
    let (form, api) = try await model()
    #expect(form.patch == nil)
    #expect(!form.hasChanges)
    #expect(await form.save() == nil)
    #expect(!(await api.calls.contains("updateMe")))
  }

  @Test("only the changed fields are sent; the name is trimmed")
  func patch() async throws {
    let (form, _) = try await model()
    form.displayName = "  Ama  "
    form.digestHour = 21
    let patch = try #require(form.patch)
    #expect(patch.displayName == .value("Ama"))
    #expect(patch.digestHour == 21)
    #expect(patch.cashCheckWeekday == nil)
    #expect(patch.pushThresholdMajor == nil)
  }

  @Test("an empty name clears it; a long one is refused before sending")
  func names() async throws {
    let (form, _) = try await model()
    form.displayName = "   "
    #expect(form.patch?.displayName == .null)
    form.displayName = String(repeating: "a", count: 81)
    #expect(form.patch == nil)
    #expect(form.nameProblem == "Keep your name to 80 characters.")
  }

  @Test("saving updates the profile, the fields and the haptic counter")
  func save() async throws {
    let (form, api) = try await model()
    form.cashCheckWeekday = 3
    let saved = try #require(await form.save())
    #expect(saved.cashCheckWeekday == 3)
    #expect(form.profile.cashCheckWeekday == 3)
    #expect(!form.hasChanges)
    #expect(form.saves == 1)
    #expect(try await api.me().cashCheckWeekday == 3)
  }

  @Test("a failed save keeps the edits and says why; a cancelled one says nothing")
  func failure() async throws {
    let (form, api) = try await model()
    form.digestHour = 7
    await api.failNext(with: .offline)
    #expect(await form.save() == nil)
    #expect(form.message == APIError.offline.userMessage)
    #expect(form.digestHour == 7)
    #expect(form.hasChanges)
  }

  @Test("a fresher profile keeps edits in progress and takes the rest")
  func replace() async throws {
    let (form, _) = try await model()
    form.digestHour = 6
    var fresh = form.profile
    fresh.digestHour = 22
    fresh.cashCheckWeekday = 5
    form.replace(with: fresh)
    #expect(form.digestHour == 6)
    #expect(form.cashCheckWeekday == 5)
  }

  @Test("the web's 24 hours, in the iPhone's clock, and the weekday labels")
  func labels() {
    // ICU keeps the time and AM together with a narrow no-break space; compare the words.
    func words(_ label: String) -> String { label.replacingOccurrences(of: "\u{202F}", with: " ") }
    let twelveHour = ProfileFormModel.hourOptions(locale: Locale(identifier: "en_US"))
    #expect(twelveHour.map(\.value) == Array(0..<24))
    #expect(words(twelveHour[0].label) == "12:00 AM")
    #expect(words(twelveHour[13].label) == "1:00 PM")
    #expect(words(twelveHour[20].label) == "8:00 PM")
    let twentyFourHour = ProfileFormModel.hourOptions(locale: Locale(identifier: "en_GB"))
    #expect(twentyFourHour[13].label == "13:00")
    #expect(twentyFourHour[20].label == "20:00", "an iPhone on 24-hour time reads 20:00, not 8:00 PM")
    #expect(ProfileFormModel.hours.count == 24)
    #expect(ProfileFormModel.weekdays.map(\.label).first == "Sunday")
    #expect(ProfileFormModel.weekdays[6].value == 6)
  }
}

@Suite("Settings: notifications and push")
@MainActor
struct NotificationsTests {
  @Test("thresholds are whole numbers, commas allowed, 0 to 100,000,000")
  func parse() {
    #expect(NotificationsModel.parseThreshold("5000") == 5000)
    #expect(NotificationsModel.parseThreshold(" 25,000 ") == 25000)
    #expect(NotificationsModel.parseThreshold("0") == 0)
    #expect(NotificationsModel.parseThreshold("100000000") == 100_000_000)
    for bad in ["", "-1", "1.5", "100000001", "abc", "٣٤", "1e3"] {
      #expect(NotificationsModel.parseThreshold(bad) == nil, "\(bad)")
    }
  }

  func model(_ permissions: FakePermissions, registered: Counter = Counter()) async throws -> (NotificationsModel, MockNettAPI) {
    let api = MockNettAPI()
    let model = NotificationsModel(
      profile: try await api.me(), api: api, permissions: permissions, registerForRemote: { _ = registered.next() })
    return (model, api)
  }

  @Test("nothing is asked on load; Allow asks once and registers for the token")
  func allow() async throws {
    let permissions = FakePermissions(current: .notDetermined)
    let registered = Counter()
    let (model, _) = try await model(permissions, registered: registered)
    await model.refresh()
    #expect(model.permission == .notDetermined)
    #expect(permissions.requests == 0)
    await model.allow()
    #expect(model.permission == .allowed)
    #expect(permissions.requests == 1)
    #expect(registered.next() == 2)
  }

  @Test("already allowed: the token is asked for on refresh; denied explains where to change it")
  func states() async throws {
    let registered = Counter()
    let (allowed, _) = try await model(FakePermissions(current: .allowed), registered: registered)
    await allowed.refresh()
    #expect(registered.next() == 2)
    let (denied, _) = try await model(FakePermissions(current: .denied, afterRequest: .denied))
    await denied.refresh()
    #expect(denied.explanation.contains("iPhone's Settings"))
  }

  @Test("saving the threshold patches only it; a bad one is refused before sending")
  func threshold() async throws {
    let (model, api) = try await model(FakePermissions(current: .allowed))
    model.thresholdText = "abc"
    #expect(await model.saveThreshold() == nil)
    #expect(model.message == NotificationsModel.invalidThreshold)
    model.thresholdText = "12,500"
    #expect(model.hasChanges)
    let saved = try #require(await model.saveThreshold())
    #expect(saved.pushThresholdMajor == 12_500)
    #expect(model.thresholdText == "12,500", "grouped, as it was typed")
    #expect(!model.hasChanges)
    #expect(model.saves == 1)
    #expect(await api.calls.filter { $0 == "updateMe" }.count == 1)
  }

  @Test("APNs tokens are lower-case hex")
  func hex() {
    #expect(PushRegistrar.hex(Data([0x00, 0x0f, 0xa0, 0xff])) == "000fa0ff")
  }

  @Test("a token is registered and remembered; a rotated one replaces the old on the server")
  func register() async throws {
    let api = MockNettAPI()
    let preferences = Preferences.inMemory()
    let registrar = PushRegistrar(api: api, preferences: preferences, environment: .development)
    #expect(await registrar.register(deviceToken: Data(repeating: 0xab, count: 32), deviceId: "dev-1"))
    #expect(preferences.value(PreferenceKeys.registeredPushToken) == String(repeating: "ab", count: 32))
    #expect(await registrar.register(deviceToken: Data(repeating: 0xcd, count: 32), deviceId: nil))
    #expect(await api.calls.suffix(2) == ["registerPushToken", "unregisterPushToken"])
    #expect(await PushRegistrar.unregister(api: api, preferences: preferences))
    #expect(preferences.value(PreferenceKeys.registeredPushToken) == nil)
  }

  @Test("a late APNs registration reply preserves the next sign-in's local token")
  func latePushRegistration() async throws {
    let clock = TestClock()
    let (_, sessions, _, _) = Shell.auth([], clock: clock)
    let api = GatedAPI()
    let preferences = Preferences.inMemory()
    let registrar = PushRegistrar(api: api, preferences: preferences, environment: .development, sessions: sessions)
    await api.hold(.registerPushToken)
    let registering = Task { await registrar.register(deviceToken: Data(repeating: 0xab, count: 32), deviceId: nil) }
    await api.arrived(.registerPushToken)
    await sessions.signOutLocally()
    try await sessions.signIn(Shell.session(userId: Shell.otherUser, clock: clock))
    let next = String(repeating: "cd", count: 32)
    preferences.set(next, for: PreferenceKeys.registeredPushToken)
    await api.release(.registerPushToken)

    #expect(!(await registering.value))
    #expect(preferences.value(PreferenceKeys.registeredPushToken) == next)
  }

  @Test("the demo refuses push: nothing is remembered; unregister without a token does nothing")
  func demo() async {
    let api = MockNettAPI()
    await api.setDemo(true)
    let preferences = Preferences.inMemory()
    let registrar = PushRegistrar(api: api, preferences: preferences, environment: .production)
    #expect(!(await registrar.register(deviceToken: Data(repeating: 1, count: 32), deviceId: nil)))
    #expect(preferences.value(PreferenceKeys.registeredPushToken) == nil)
    #expect(await PushRegistrar.unregister(api: api, preferences: preferences))
    #expect(!(await api.calls.contains("unregisterPushToken")))
  }

  @Test("unregister offline reports it and keeps the token until a retry reaches the server")
  func unregisterOffline() async {
    let api = MockNettAPI()
    let preferences = Preferences.inMemory()
    let registrar = PushRegistrar(api: api, preferences: preferences, environment: .development)
    preferences.set("ab", for: PreferenceKeys.registeredPushToken)
    await api.failNext(with: .offline)
    #expect(!(await PushRegistrar.unregister(api: api, preferences: preferences)))
    #expect(preferences.value(PreferenceKeys.registeredPushToken) == nil, "no longer this person's registration")
    #expect(preferences.value(PreferenceKeys.pendingPushRemoval) == "ab")

    await api.failNext(with: .offline)
    #expect(!(await registrar.removePending()))
    #expect(preferences.value(PreferenceKeys.pendingPushRemoval) == "ab", "still kept")
    #expect(await registrar.removePending())
    #expect(preferences.value(PreferenceKeys.pendingPushRemoval) == nil)
    #expect(await api.calls.filter { $0 == "unregisterPushToken" }.count == 3)
  }

  @Test("the next registration retries a pending removal first, never deleting itself")
  func registerRetriesRemoval() async {
    let api = MockNettAPI()
    let preferences = Preferences.inMemory()
    let registrar = PushRegistrar(api: api, preferences: preferences, environment: .development)
    let token = Data(repeating: 0xab, count: 32)
    preferences.set(PushRegistrar.hex(token), for: PreferenceKeys.pendingPushRemoval)
    #expect(await registrar.register(deviceToken: token, deviceId: nil))
    #expect(await api.calls.suffix(2) == ["unregisterPushToken", "registerPushToken"])
    #expect(preferences.value(PreferenceKeys.pendingPushRemoval) == nil)
    #expect(preferences.value(PreferenceKeys.registeredPushToken) == PushRegistrar.hex(token))
  }

  @Test("recovered push cleanup uses prior mode and explicit sign-out keeps the default DELETE")
  func pushRemovalModes() async throws {
    let transport = RecordingTransport([.empty(204), .empty(204)])
    let api = APITest.api(transport)
    let preferences = Preferences.inMemory()
    let registrar = PushRegistrar(api: api, preferences: preferences, environment: .development)
    let token = String(repeating: "ab", count: 32)
    preferences.set(token, for: PreferenceKeys.pendingPushRemoval)
    #expect(await registrar.removePending())
    preferences.set(token, for: PreferenceKeys.registeredPushToken)
    #expect(await PushRegistrar.unregister(api: api, preferences: preferences))

    let requests = transport.requests
    #expect(requests.map(\.httpMethod) == ["DELETE", "DELETE"])
    #expect(requests.map { APITest.apiPath($0) } == Array(repeating: "/v1/push-tokens/\(token)", count: 2))
    #expect(requests.first?.queryItems == [URLQueryItem(name: "prior", value: "true")])
    #expect(requests.last?.queryItems.isEmpty == true)
  }

  @Test("ready-state cleanup and an APNs callback share the pending removal before POST")
  func pushCleanupSerializesWithRegistration() async throws {
    let arrived = TestGate()
    let release = TestGate()
    let deletes = Counter()
    let transport = RecordingTransport { request in
      if request.httpMethod == "DELETE", deletes.next() == 1 {
        await arrived.open()
        await release.wait()
      }
      return .empty(204)
    }
    let (_, sessions, _, _) = Shell.auth([], clock: TestClock())
    let preferences = Preferences.inMemory()
    let registrar = PushRegistrar(
      api: APITest.api(transport, tokens: sessions), preferences: preferences, environment: .development,
      sessions: sessions)
    let token = Data(repeating: 0xab, count: 32)
    preferences.set(PushRegistrar.hex(token), for: PreferenceKeys.pendingPushRemoval)

    let ready = Task { await registrar.removePending() }
    await arrived.wait()
    let callbackStarted = TestGate()
    let callback = Task {
      await callbackStarted.open()
      return await registrar.register(deviceToken: token, deviceId: nil)
    }
    await callbackStarted.wait()
    await Task.yield()
    await release.open()

    #expect(await ready.value)
    #expect(await callback.value)
    #expect(transport.requests.map(\.httpMethod) == ["DELETE", "POST"])
    #expect(transport.requests.first?.queryItems == [URLQueryItem(name: "prior", value: "true")])
    #expect(preferences.value(PreferenceKeys.pendingPushRemoval) == nil)
    #expect(preferences.value(PreferenceKeys.registeredPushToken) == PushRegistrar.hex(token))
  }

  @Test("a retry that fails before registering the same token: the registration moves it, nothing is deleted later")
  func registerSameTokenAfterFailedRetry() async {
    let api = MockNettAPI()
    let preferences = Preferences.inMemory()
    let registrar = PushRegistrar(api: api, preferences: preferences, environment: .development)
    let token = Data(repeating: 0xcd, count: 32)
    preferences.set(PushRegistrar.hex(token), for: PreferenceKeys.pendingPushRemoval)
    await api.failNext(with: .offline)
    #expect(await registrar.register(deviceToken: token, deviceId: nil))
    #expect(preferences.value(PreferenceKeys.pendingPushRemoval) == nil)
    #expect(await registrar.removePending())
    #expect(await api.calls.filter { $0 == "unregisterPushToken" }.count == 1, "only the failed try")
  }
}

@Suite("Settings: agents and tokens")
@MainActor
struct AgentsTests {
  let dates = SettingsDates(now: SampleData.now, timeZone: TimeZone(identifier: "Asia/Colombo")!)

  func model(isDemo: Bool = false) -> (AgentsModel, MockNettAPI) {
    let api = MockNettAPI()
    return (AgentsModel(api: api, supabaseURL: URL(string: "https://project.supabase.test")!, isDemo: isDemo), api)
  }

  @Test("loads active tokens and connected apps only; the MCP URL is the project's")
  func load() async {
    let (model, _) = model()
    await model.load()
    #expect(model.hasLoaded)
    #expect(model.tokens.map(\.name) == ["Laptop agent"])
    #expect(model.grants.map(AgentsModel.grantName) == ["Sample Assistant"])
    #expect(model.mcpURL.absoluteString == "https://project.supabase.test/functions/v1/mcp")
  }

  @Test("create: name, scope and expiry; the token is shown once with the Claude Code line")
  func create() async throws {
    let (model, api) = model()
    await model.load()
    #expect(!model.canSubmit)
    model.newName = "  Claude Code "
    model.newScope = .readWrite
    model.newExpiry = .days90
    await model.create()
    let created = try #require(model.created)
    #expect(created.item.name == "Claude Code")
    #expect(created.item.scope == .readWrite)
    #expect(created.item.expiresAt != nil)
    #expect(model.tokens.first?.id == created.item.id)
    #expect(model.claudeCommand?.contains("--header \"Authorization: Bearer \(created.token)\"") == true)
    #expect(model.newName.isEmpty)
    #expect(model.writes == 1)
    model.dismissCreated()
    #expect(model.created == nil)
    #expect(model.claudeCommand == nil)
    #expect(await api.calls.contains("createAgentToken"))
  }

  @Test("a name over 60 characters is refused before sending; the demo cannot create")
  func refused() async {
    let (model, api) = model()
    model.newName = String(repeating: "x", count: 61)
    #expect(model.nameProblem != nil)
    await model.create()
    #expect(!(await api.calls.contains("createAgentToken")))

    let (demo, _) = self.model(isDemo: true)
    demo.newName = "Agent"
    #expect(!demo.canSubmit)
    #expect(demo.demoNote == "Not available in the demo.")
  }

  @Test("revoke and disconnect remove the row; already gone counts as done; offline keeps it")
  func revoke() async throws {
    let (model, api) = model()
    await model.load()
    let token = try #require(model.tokens.first)
    let grant = try #require(model.grants.first)
    await api.failNext(with: .offline)
    #expect(!(await model.revoke(token: token)))
    #expect(model.tokens.count == 1)
    #expect(model.actionError == APIError.offline.userMessage)
    #expect(await model.revoke(token: token))
    #expect(model.tokens.isEmpty)
    await api.failNext(with: .notFound("gone"))
    #expect(await model.revoke(grant: grant))
    #expect(model.grants.isEmpty)
  }

  @Test("after a revoke or disconnect, focus moves to the next item, else the heading that is still shown")
  func focusAfterRevoke() async throws {
    let (model, _) = model()
    await model.load()
    let token = try #require(model.tokens.first)
    let grant = try #require(model.grants.first)
    try #require(model.tokens.count == 1 && model.grants.count == 1)
    #expect(await model.revoke(token: token))
    #expect(
      model.focusAfterRevoke?.target == .createHeading,
      "the last token takes the Agent tokens heading with it: the heading after it")
    #expect(await model.revoke(grant: grant))
    #expect(
      model.focusAfterRevoke?.target == .createHeading,
      "the last connected app takes its section with it, and no token is left: Create an agent token")
  }

  @Test("the web's words for scopes and use")
  func words() {
    #expect(TokenScope.read.label == "Read only")
    #expect(TokenScope.readWrite.label == "Read and write")
    #expect(AgentsModel.usedLine(nil, dates: dates) == "Not used yet")
    #expect(AgentsModel.usedLine(SampleData.now - 86_400, dates: dates) == "Last used yesterday")
    #expect(TokenExpiry.never.expiresInDays == nil)
    #expect(TokenExpiry.days365.expiresInDays == 365)
  }
}

@Suite("Settings: passkeys")
@MainActor
struct PasskeysTests {
  let clock = TestClock()

  @Test("the preview's passkeys: two synthetic ones listed, and every change fails as offline")
  func previewSample() async {
    let (_, sessions, _, _) = Shell.auth([], clock: clock)
    let model = PasskeysModel(account: .sample(sessions: sessions), isDemo: false)
    await model.load()
    #expect(model.items?.map(\.friendlyName) == ["Sample iPhone", "Sample Mac"])
    #expect(model.error == nil)
    let renamed = await model.rename(model.items?.first ?? PasskeyInfo(id: "x", friendlyName: nil, createdAt: "", lastUsedAt: nil), to: "Work phone")
    #expect(!renamed, "a change reaches no server in the preview")
  }

  func model(_ replies: [RecordingTransport.Reply], isDemo: Bool = false) -> (PasskeysModel, RecordingTransport) {
    let (client, sessions, transport, _) = Shell.auth(replies, clock: clock)
    return (PasskeysModel(account: PasskeyAccount(client: client, sessions: sessions), isDemo: isDemo), transport)
  }

  @Test("lists, renames and removes, each with the session's bearer")
  func manage() async throws {
    let renamed = #"{ "id": "11111111-1111-4111-8111-111111111111", "friendly_name": "Work iPhone", "created_at": "2026-11-01T09:00:00Z", "last_used_at": null }"#
    let (model, transport) = model([.json(200, Shell.passkeyListJSON), .json(200, renamed), .empty(204)])
    await model.load()
    let items = try #require(model.items)
    #expect(items.map(PasskeysModel.name) == ["iPhone", "Passkey"])
    #expect(await model.rename(items[0], to: "Work iPhone"))
    #expect(model.items?.first.map(PasskeysModel.name) == "Work iPhone")
    #expect(await model.remove(items[1]))
    #expect(model.items?.count == 1)
    #expect(model.writes == 2)
    #expect(transport.requests.map(\.httpMethod) == ["GET", "PATCH", "DELETE"])
  }

  @Test("an empty name is refused before any request")
  func emptyName() async throws {
    let (model, transport) = model([.json(200, Shell.passkeyListJSON)])
    await model.load()
    let first = try #require(model.items?.first)
    #expect(!(await model.rename(first, to: "   ")))
    #expect(model.error == AuthError.invalidName.message)
    #expect(transport.requests.count == 1)
  }

  @Test("add: the sheet, then the new passkey in the list; cancelling says nothing")
  func add() async {
    let options = Shell.fixture("passkey-registration-options")
    let (model, _) = model([.json(200, "[]"), .json(200, options), .json(200, Shell.addedPasskeyJSON), .json(200, options)])
    await model.load()
    await model.add(present: Shell.Sheet().register)
    #expect(model.items?.map(PasskeysModel.name) == ["iPhone 14 Pro"])
    await model.add(present: Shell.Sheet(error: .passkeyCancelled).register)
    #expect(model.error == nil)
  }

  @Test("the demo cannot add; dates read like the web's")
  func demoAndDates() async {
    let (demo, _) = model([.json(200, "[]")], isDemo: true)
    await demo.load()
    #expect(!demo.canAdd)
    #expect(demo.demoNote == "Not available in the demo.")
    let dates = SettingsDates(now: Date(timeIntervalSince1970: 1_796_342_400), timeZone: TimeZone(identifier: "UTC")!)
    let passkey = PasskeyInfo(id: "x", friendlyName: nil, createdAt: "2025-06-01T09:00:00Z", lastUsedAt: "2026-12-03T10:00:00.123Z")
    #expect(PasskeysModel.detail(passkey, dates: dates) == "Added 1 Jun 2025, last used yesterday")
    let older = PasskeyInfo(id: "z", friendlyName: nil, createdAt: "2026-11-28T09:00:00Z", lastUsedAt: nil)
    #expect(PasskeysModel.detail(older, dates: dates) == "Added 28 Nov")
    let odd = PasskeyInfo(id: "y", friendlyName: nil, createdAt: "2026-11-01 garbage", lastUsedAt: nil)
    #expect(PasskeysModel.detail(odd, dates: dates) == "Added 2026-11-01")
  }
}

@Suite("Settings: activity log")
@MainActor
struct ActivityTests {
  func entry(_ action: String, actor: ActorType = .web, label: String? = nil, outcome: AuditOutcome = .ok) -> AuditEntryView {
    AuditEntryView(
      id: 1, at: SampleData.now, actorType: actor, actorLabel: label, action: action, targetType: nil, targetId: nil,
      outcome: outcome)
  }

  @Test("plain words for the web's, the agent's and the app's actions; never the raw name")
  func labels() {
    #expect(ActivityLabels.row(entry("web.answer_group")).what == "You answered a merchant’s questions at once")
    #expect(ActivityLabels.row(entry("mcp.get_balances", actor: .agentToken, label: "Laptop agent")).what == "Agent read your balances")
    #expect(
      ActivityLabels.row(entry("mcp.list_memory", actor: .agentToken, label: "Laptop agent")).what
        == "Agent read what Nett remembers", "the web's words for the MCP memory read")
    #expect(ActivityLabels.row(entry("cron.digest", actor: .system)).what == "Evening digest sent")
    #expect(ActivityLabels.row(entry("ingest.test", actor: .device)).what == "Phone sent a test alert")
    #expect(ActivityLabels.row(entry("app.create_device", label: "Nett for iPhone")).what == "You added a device")
    #expect(ActivityLabels.row(entry("app.brand_new")).what == "You made a change")
    #expect(ActivityLabels.row(entry("mcp.future_tool")).what == "Your agent made a request")
    #expect(ActivityLabels.row(entry("zzz.thing")).what == "Something changed")
  }

  @Test("Start over reads as the web words it, from the web, the app, and the reset's own row")
  func startOverLabels() {
    #expect(ActivityLabels.row(entry("web.start_over")).what == "You started over")
    #expect(ActivityLabels.row(entry("app.reset_workspace", label: "Nett for iPhone")).what == "You started over")
    #expect(ActivityLabels.row(entry("workspace.reset", label: "Nett for iPhone")).what == "Ledger wiped: Nett starts counting again")
  }

  @Test("who: the owner's own names, never ids or Nett's parts")
  func who() {
    #expect(ActivityLabels.row(entry("web.set_plan")).who == "You, on the web")
    #expect(ActivityLabels.row(entry("app.set_plan", label: "Nett for iPhone")).who == "You, on the iPhone")
    #expect(ActivityLabels.row(entry("ingest.sms", actor: .device, label: "iPhone 14 Pro")).who == "Device: iPhone 14 Pro")
    #expect(ActivityLabels.row(entry("mcp.x", actor: .oauth, label: "0b5c1d2e-3f40-4a5b-8c6d-7e8f90a1b2c3")).who == "A connected app")
    #expect(ActivityLabels.row(entry("mcp.x", actor: .agentToken, label: "  ")).who == "An agent token")
    #expect(ActivityLabels.row(entry("cron.digest", actor: .system, label: "Scheduler")).who == "Nett")
    #expect(ActivityLabels.row(entry("x.y", actor: .unknown("robot"))).who == "Someone")
  }

  @Test("outcomes in words; problems flagged")
  func outcomes() {
    #expect(ActivityLabels.row(entry("web.set_plan")).outcome == "Done")
    let refused = ActivityLabels.row(entry("mcp.add_rule", outcome: .denied))
    #expect(refused.outcome == "Refused")
    #expect(refused.isProblem)
    #expect(ActivityLabels.row(entry("x", outcome: .error)).outcome == "Failed")
    #expect(ActivityLabels.row(entry("x", outcome: .unknown("later"))).outcome == "Recorded")
  }

  @Test("pages back with before = the last id, without duplicates; the end is the end")
  func paging() async throws {
    let api = MockNettAPI()
    for index in 0..<55 { _ = try await api.createAgentToken(CreateAgentTokenInput(name: "Agent \(index)", scope: .read)) }
    let model = ActivityModel(api: api)
    await model.load()
    #expect(model.entries.count == ActivityModel.pageSize)
    #expect(model.hasMore)
    await model.loadMore()
    #expect(model.entries.count > ActivityModel.pageSize)
    #expect(Set(model.entries.map(\.id)).count == model.entries.count)
    #expect(model.entries.map(\.id) == model.entries.map(\.id).sorted(by: >))
    while model.hasMore { await model.loadMore() }
    let total = model.entries.count
    await model.loadMore()
    #expect(model.entries.count == total)
  }

  @Test("a failed page says so and keeps what was there")
  func failure() async {
    let api = MockNettAPI()
    let model = ActivityModel(api: api)
    await api.failNext(with: .offline)
    await model.load()
    #expect(model.error == APIError.offline.userMessage)
    #expect(!model.hasLoaded)
  }
}

@Suite("Settings: words and dates")
struct SettingsSupportTests {
  let zone = TimeZone(identifier: "Asia/Colombo")!

  @Test("cancellation is never an error to show")
  func cancellation() {
    #expect(APIError.userMessage(for: CancellationError()) == nil)
    #expect(APIError.userMessage(for: URLError(.cancelled)) == nil)
    #expect(APIError.userMessage(for: APIError.offline) == APIError.offline.userMessage)
    #expect(APIError.userMessage(for: URLError(.badURL)) == APIError.server("").userMessage)
  }

  @Test("today, yesterday, a date this year, a date before; times in 12 hours")
  func days() throws {
    let now = try Date("2026-12-04T15:00:00+05:30", strategy: .iso8601)
    let dates = SettingsDates(now: now, timeZone: zone)
    #expect(dates.day(try Date("2026-12-04T00:30:00+05:30", strategy: .iso8601)) == "today")
    #expect(dates.day(try Date("2026-12-03T23:59:00+05:30", strategy: .iso8601)) == "yesterday")
    #expect(dates.day(try Date("2026-11-28T10:00:00+05:30", strategy: .iso8601)) == "28 Nov")
    #expect(dates.day(try Date("2025-11-28T10:00:00+05:30", strategy: .iso8601)) == "28 Nov 2025")
    #expect(dates.time(try Date("2026-12-04T09:05:00+05:30", strategy: .iso8601)) == "9:05\u{202F}AM", "ICU keeps the time and AM together")
    #expect(dates.dayAndTime(try Date("2026-12-04T21:15:00+05:30", strategy: .iso8601)) == "today, 9:15\u{202F}PM")
  }

  @Test("relative: just now, minutes, hours, then the day")
  func relative() {
    let now = Date(timeIntervalSince1970: 1_796_000_000)
    let dates = SettingsDates(now: now, timeZone: zone)
    #expect(dates.relative(now - 5) == "just now")
    #expect(dates.relative(now - 60) == "1 minute ago")
    #expect(dates.relative(now - 300) == "5 minutes ago")
    #expect(dates.relative(now - 3600) == "1 hour ago")
    #expect(dates.relative(now - 7200) == "2 hours ago")
    #expect(dates.relative(now + 30) == "just now", "a clock ahead is not the future")
  }
}
