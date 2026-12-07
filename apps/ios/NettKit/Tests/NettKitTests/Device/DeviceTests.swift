import Foundation
import Synchronization
import Testing

@testable import NettKit

@Suite("Device: model names")
struct DeviceModelNameTests {
  @Test(
    "machine identifiers from the iPhone 11 to the iPhone 17 family",
    arguments: [
      ("iPhone12,1", "iPhone 11"), ("iPhone12,5", "iPhone 11 Pro Max"),
      ("iPhone12,8", "iPhone SE (2nd generation)"), ("iPhone13,1", "iPhone 12 mini"),
      ("iPhone14,2", "iPhone 13 Pro"), ("iPhone14,6", "iPhone SE (3rd generation)"),
      ("iPhone14,7", "iPhone 14"), ("iPhone15,2", "iPhone 14 Pro"), ("iPhone15,3", "iPhone 14 Pro Max"),
      ("iPhone15,4", "iPhone 15"), ("iPhone16,2", "iPhone 15 Pro Max"), ("iPhone17,1", "iPhone 16 Pro"),
      ("iPhone17,3", "iPhone 16"), ("iPhone17,5", "iPhone 16e"), ("iPhone18,1", "iPhone 17 Pro"),
      ("iPhone18,2", "iPhone 17 Pro Max"), ("iPhone18,3", "iPhone 17"), ("iPhone18,4", "iPhone Air"),
    ])
  func known(machine: String, name: String) {
    #expect(DeviceModelName.name(machine: machine) == name)
  }

  @Test("every name fits the server's 60-character device name and is unique")
  func namesFit() {
    let names = Array(DeviceModelName.names.values)
    #expect(names.allSatisfy { !$0.isEmpty && $0.count <= 60 })
    #expect(Set(names).count == names.count)
    #expect(DeviceModelName.names.keys.allSatisfy { $0.hasPrefix("iPhone") })
  }

  @Test("an unknown model is plainly an iPhone; an iPad is an iPad", arguments: [("iPhone19,1", "iPhone"), ("iPhone", "iPhone"), ("", "iPhone"), ("iPad16,3", "iPad"), ("Watch7,1", "iPhone")])
  func fallback(machine: String, name: String) {
    #expect(DeviceModelName.name(machine: machine) == name)
  }

  @Test("in a simulator, the simulated model names it")
  func simulator() {
    #expect(DeviceModelName.name(machine: "arm64", environment: ["SIMULATOR_MODEL_IDENTIFIER": "iPhone15,2"]) == "iPhone 14 Pro (Simulator)")
    #expect(DeviceModelName.name(machine: "x86_64", environment: ["SIMULATOR_MODEL_IDENTIFIER": "iPhone99,9"]) == "iPhone (Simulator)")
    #expect(DeviceModelName.name(machine: "arm64") == "iPhone Simulator")
    #expect(DeviceModelName.name(machine: "arm64", environment: ["SIMULATOR_MODEL_IDENTIFIER": ""]) == "iPhone Simulator")
  }

  @Test("the identifier is read from this machine (a Mac host reads its architecture)")
  func current() {
    let machine = DeviceModelName.machineIdentifier()
    #expect(!machine.isEmpty)
    #expect(!DeviceModelName.current.isEmpty)
  }
}

@Suite("Device: one device per install")
struct DeviceRegistrationTests {
  static let token = "nett_dev_" + String(repeating: "a", count: 32)
  let mine = StoredDevice(deviceId: "dev-1", token: DeviceRegistrationTests.token, userId: "user-a", name: "iPhone 14 Pro")

  @Test("nothing stored: create")
  func nothingStored() {
    #expect(DeviceRegistration.decide(stored: nil, currentUserId: "user-a", serverDevices: []) == .create)
  }

  @Test("this user's device, listed and active: reuse (ids compare without case)")
  func reuse() {
    let servers = [ServerDevice(id: "other", revoked: false), ServerDevice(id: "DEV-1", revoked: false)]
    #expect(DeviceRegistration.decide(stored: mine, currentUserId: "user-a", serverDevices: servers) == .reuse(mine))
  }

  @Test("another user's item (left by an uninstall): create, never revoke theirs")
  func otherUser() {
    let servers = [ServerDevice(id: "dev-1", revoked: false)]
    #expect(DeviceRegistration.decide(stored: mine, currentUserId: "user-b", serverDevices: servers) == .create)
  }

  @Test("this user's device revoked (Stop saving texts, or the web): create")
  func revoked() {
    #expect(DeviceRegistration.decide(stored: mine, currentUserId: "user-a", serverDevices: [ServerDevice(id: "dev-1", revoked: true)]) == .create)
  }

  @Test("this user's device no longer listed: create")
  func gone() {
    #expect(DeviceRegistration.decide(stored: mine, currentUserId: "user-a", serverDevices: [ServerDevice(id: "dev-2", revoked: false)]) == .create)
  }

  @Test(
    "this user's active device with an unusable stored token: revoke it, then create",
    arguments: ["", "nett_dev_short", "nett_pat_" + String(repeating: "a", count: 32), "nett_dev_" + String(repeating: "!", count: 32)])
  func replace(token: String) {
    var broken = mine
    broken.token = token
    #expect(
      DeviceRegistration.decide(stored: broken, currentUserId: "user-a", serverDevices: [ServerDevice(id: "dev-1", revoked: false)])
        == .replace(revokeId: "dev-1"))
  }

  @Test("token shape is the server's: nett_dev_ + 32 base62")
  func tokenShape() {
    #expect(DeviceRegistration.isUsableToken("nett_dev_0123456789ABCDEFGHIJKLMNOPQRSTUV"))
    #expect(!DeviceRegistration.isUsableToken("nett_dev_0123456789ABCDEFGHIJKLMNOPQRSTUVW"))
    #expect(!DeviceRegistration.isUsableToken(" nett_dev_0123456789ABCDEFGHIJKLMNOPQRSTUV"))
  }

  @Test("exhaustively: only a usable, listed, active device of this user is ever reused")
  func exhaustive() {
    for storedUser in ["user-a", "user-b"] {
      for listed in [false, true] {
        for revokedFlag in [false, true] {
          for usable in [false, true] {
            var device = mine
            device.userId = storedUser
            device.token = usable ? Self.token : "bad"
            let servers = listed ? [ServerDevice(id: "dev-1", revoked: revokedFlag)] : []
            let decision = DeviceRegistration.decide(stored: device, currentUserId: "user-a", serverDevices: servers)
            let active = storedUser == "user-a" && listed && !revokedFlag
            let expected: DeviceRegistrationDecision = !active ? .create : usable ? .reuse(device) : .replace(revokeId: "dev-1")
            #expect(decision == expected, "user \(storedUser) listed \(listed) revoked \(revokedFlag) usable \(usable)")
          }
        }
      }
    }
  }
}

/// A fake app API for the registrar: records calls, can be held back with a gate.
final class FakeDevicesAPI: Sendable {
  private struct State {
    var devices: [ServerDevice] = []
    var created = 0
    var revoked: [String] = []
    var calls: [String] = []
  }

  private let state = Mutex(State())
  let gate: TestGate?

  init(devices: [ServerDevice] = [], gate: TestGate? = nil) {
    self.gate = gate
    state.withLock { $0.devices = devices }
  }

  var created: Int { state.withLock { $0.created } }
  var revoked: [String] { state.withLock { $0.revoked } }
  var calls: [String] { state.withLock { $0.calls } }
  var activeCount: Int { state.withLock { $0.devices.filter { !$0.revoked }.count } }

  func registrar(store: DeviceTokenStore, sessions: SessionManager? = nil) -> DeviceRegistrar {
    DeviceRegistrar(
      store: store, sessions: sessions,
      listDevices: { self.state.withLock { $0.calls.append("list"); return $0.devices } },
      createDevice: { name in
        if let gate = self.gate { await gate.wait() }
        return self.state.withLock {
          $0.created += 1
          let id = "dev-new-\($0.created)"
          $0.devices.append(ServerDevice(id: id, revoked: false))
          $0.calls.append("create \(name)")
          return DeviceRegistrar.Created(id: id, token: "nett_dev_" + String(repeating: "b", count: 32))
        }
      },
      revokeDevice: { id in
        self.state.withLock {
          $0.revoked.append(id)
          $0.calls.append("revoke \(id)")
          $0.devices = $0.devices.map { $0.id == id ? ServerDevice(id: id, revoked: true) : $0 }
        }
      })
  }
}

@Suite("Device: the registrar")
struct DeviceRegistrarTests {
  @Test("starting capture during sign-out refuses to register a device")
  func refusesRegistrationDuringSignOut() async throws {
    let (_, sessions, _, _) = Shell.auth([], clock: TestClock())
    let store = Shell.deviceStore()
    let api = FakeDevicesAPI()
    let registrar = api.registrar(store: store, sessions: sessions)
    _ = await sessions.beginSignOut(userId: Shell.userId) { $0 }

    await #expect(throws: CancellationError.self) {
      try await registrar.ensureDevice(userId: Shell.userId, name: "iPhone")
    }
    #expect(api.calls.isEmpty)
    #expect(try store.load() == nil)
  }

  @Test("device registration cannot store an old reply after sign-out begins", arguments: [false, true])
  func refusesLateDeviceRegistration(_ replacement: Bool) async throws {
    let clock = TestClock()
    let (_, sessions, _, _) = Shell.auth([], clock: clock)
    let store = Shell.deviceStore()
    let gate = TestGate()
    let api = FakeDevicesAPI(gate: gate)
    let registrar = api.registrar(store: store, sessions: sessions)
    let registration = Task { try await registrar.ensureDevice(userId: Shell.userId, name: "iPhone") }
    while await gate.waiters < 1 { await Task.yield() }
    _ = await sessions.beginSignOut(userId: Shell.userId) { $0 }
    let next = StoredDevice(deviceId: "new", token: Shell.usableToken("z"), userId: Shell.otherUser, name: "iPhone")
    if replacement {
      try await sessions.signIn(Shell.session(userId: Shell.otherUser, clock: clock))
      try store.save(next)
    }
    await gate.open()
    await #expect(throws: CancellationError.self) { try await registration.value }
    #expect(try store.load() == (replacement ? next : nil))
  }

  @Test("first sign-in on an install creates one device and stores it")
  func firstSignIn() async throws {
    let keychain = InMemoryKeychain()
    let api = FakeDevicesAPI()
    let device = try await api.registrar(store: DeviceTokenStore(keychain: keychain)).ensureDevice(userId: "user-a", name: "iPhone 14 Pro")
    #expect(device.deviceId == "dev-new-1")
    #expect(device.name == "iPhone 14 Pro")
    #expect(try DeviceTokenStore(keychain: keychain).load() == device)
    #expect(api.calls == ["list", "create iPhone 14 Pro"])
  }

  @Test("the next launch reuses it without creating")
  func relaunch() async throws {
    let keychain = InMemoryKeychain()
    let api = FakeDevicesAPI()
    let registrar = api.registrar(store: DeviceTokenStore(keychain: keychain))
    let first = try await registrar.ensureDevice(userId: "user-a", name: "iPhone")
    let again = try await api.registrar(store: DeviceTokenStore(keychain: keychain)).ensureDevice(userId: "user-a", name: "iPhone")
    #expect(first == again)
    #expect(api.created == 1)
  }

  @Test("an unusable stored token: the old device is revoked before the new one exists")
  func replaceOrder() async throws {
    let keychain = InMemoryKeychain()
    let store = DeviceTokenStore(keychain: keychain)
    try store.save(StoredDevice(deviceId: "dev-old", token: "corrupt", userId: "user-a", name: "iPhone"))
    let api = FakeDevicesAPI(devices: [ServerDevice(id: "dev-old", revoked: false)])
    _ = try await api.registrar(store: store).ensureDevice(userId: "user-a", name: "iPhone")
    #expect(api.calls == ["list", "revoke dev-old", "create iPhone"])
    #expect(api.activeCount == 1)
  }

  @Test("another user's item is discarded and theirs is left alone")
  func otherUsersItem() async throws {
    let keychain = InMemoryKeychain()
    let store = DeviceTokenStore(keychain: keychain)
    try store.save(StoredDevice(deviceId: "dev-theirs", token: DeviceRegistrationTests.token, userId: "user-b", name: "iPhone"))
    let api = FakeDevicesAPI()
    let device = try await api.registrar(store: store).ensureDevice(userId: "user-a", name: "iPhone")
    #expect(device.userId == "user-a")
    #expect(api.revoked.isEmpty)
    #expect(try store.load()?.deviceId == "dev-new-1")
  }

  @Test("many screens asking at once still make one device")
  func concurrent() async throws {
    let gate = TestGate()
    let api = FakeDevicesAPI(gate: gate)
    let registrar = api.registrar(store: DeviceTokenStore(keychain: InMemoryKeychain()))
    let devices = try await withThrowingTaskGroup(of: StoredDevice.self) { group in
      for _ in 0..<20 { group.addTask { try await registrar.ensureDevice(userId: "user-a", name: "iPhone") } }
      // Hold the one create call at the gate while the others arrive. Whatever the interleaving,
      // a late caller either joins the registration in flight or reuses the stored device.
      while await gate.waiters < 1 { await Task.yield() }
      for _ in 0..<100 { await Task.yield() }
      await gate.open()
      return try await group.reduce(into: [StoredDevice]()) { $0.append($1) }
    }
    #expect(Set(devices.map(\.deviceId)) == ["dev-new-1"])
    #expect(api.created == 1)
  }

  @Test("a device that cannot be stored is revoked, so no orphan stays active")
  func unstorable() async {
    struct Full: KeychainStore {
      func data(for account: String) throws(KeychainError) -> Data? { nil }
      func set(_ data: Data, for account: String) throws(KeychainError) { throw .missingEntitlement }
      func remove(_ account: String) throws(KeychainError) {}
    }
    let api = FakeDevicesAPI()
    await #expect(throws: KeychainError.missingEntitlement) {
      try await api.registrar(store: DeviceTokenStore(keychain: Full())).ensureDevice(userId: "user-a", name: "iPhone")
    }
    #expect(api.revoked == ["dev-new-1"])
    #expect(api.activeCount == 0)
  }
}
