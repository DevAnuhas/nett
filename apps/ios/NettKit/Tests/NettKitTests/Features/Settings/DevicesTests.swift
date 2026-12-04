import Foundation
import Testing

@testable import NettKit

@Suite("Settings: devices")
@MainActor
struct DevicesTests {
  let dates = SettingsDates(now: SampleData.now, timeZone: TimeZone(identifier: "Asia/Colombo")!)

  @Test("lists the phones still connected; this iPhone is marked and never revoked from here")
  func list() async throws {
    let api = MockNettAPI()
    let model = DevicesModel(api: api, thisDeviceId: SampleData.Ids.thisPhone)
    await model.load()
    #expect(model.hasLoaded)
    #expect(model.devices.map(\.id) == [SampleData.Ids.thisPhone], "the revoked iPhone 11 is hidden")
    let this = try #require(model.devices.first)
    #expect(model.isThisIPhone(this))
    #expect(!(await model.revoke(this)))
    #expect(!(await api.calls.contains("revokeDevice")))
  }

  @Test("revoke after the confirmation: gone from the list and on the server; already gone counts")
  func revoke() async throws {
    let api = MockNettAPI()
    let other = try await api.createDevice(name: "Sample iPad")
    let model = DevicesModel(api: api, thisDeviceId: SampleData.Ids.thisPhone)
    await model.load()
    let ipad = try #require(model.devices.first { $0.id == other.item.id })
    #expect(DevicesModel.Confirm.button(ipad) == "Revoke Sample iPad")
    #expect(await model.revoke(ipad))
    #expect(!model.devices.contains { $0.id == ipad.id })
    #expect(model.writes == 1)
    #expect(try await api.devices().first { $0.id == ipad.id }?.revokedAt != nil)

    let again = try await api.createDevice(name: "Sample phone")
    await model.load()
    let phone = try #require(model.devices.first { $0.id == again.item.id })
    await api.failNext(with: .notFound("No device."))
    #expect(await model.revoke(phone), "already revoked elsewhere: the same outcome")
  }

  @Test("after a revoke, VoiceOver focus moves to the next phone, else to the section heading")
  func focusAfterRevoke() async throws {
    let api = MockNettAPI()
    _ = try await api.createDevice(name: "Sample iPad")
    _ = try await api.createDevice(name: "Sample tablet")
    let model = DevicesModel(api: api, thisDeviceId: SampleData.Ids.thisPhone)
    await model.load()
    let others = model.devices.filter { !model.isThisIPhone($0) }
    try #require(others.count == 2)
    let ids = model.devices.map(\.id)
    let first = try #require(others.first)
    #expect(await model.revoke(first))
    #expect(model.focusAfterRevoke?.target == RemovalFocus.after(removing: first.id, from: ids))
    let last = try #require(model.devices.last { !model.isThisIPhone($0) })
    let before = model.focusAfterRevoke?.serial
    let idsNow = model.devices.map(\.id)
    #expect(await model.revoke(last))
    #expect(model.focusAfterRevoke?.target == RemovalFocus.after(removing: last.id, from: idsNow))
    #expect(model.focusAfterRevoke?.serial != before, "a new request each time")
  }

  @Test("a failed revoke keeps the phone and says why")
  func failure() async throws {
    let api = MockNettAPI()
    let other = try await api.createDevice(name: "Sample iPad")
    let model = DevicesModel(api: api, thisDeviceId: nil)
    await model.load()
    let ipad = try #require(model.devices.first { $0.id == other.item.id })
    await api.failNext(with: .offline)
    #expect(!(await model.revoke(ipad)))
    #expect(model.devices.contains(ipad))
    #expect(model.actionError == APIError.offline.userMessage)
  }

  @Test("the web's line: when it was last heard, how many texts, the token prefix")
  func line() throws {
    let device = try #require(SampleData.devices.first { $0.id == SampleData.Ids.thisPhone })
    #expect(DevicesModel.line(device, dates: dates).hasPrefix("Last message today, "))
    #expect(DevicesModel.line(device, dates: dates).hasSuffix(". 42 SMS. Token nett_dv_4f2a…"))
    var quiet = device
    quiet.lastUsedAt = nil
    #expect(DevicesModel.line(quiet, dates: dates) == "No messages yet. 42 SMS. Token nett_dv_4f2a…")
  }
}
