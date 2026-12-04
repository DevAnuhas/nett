import Foundation
import Testing
@testable import NettKit

@Suite("Widget: the snapshot file")
struct WidgetSnapshotTests {
  private let updatedAt = Date(timeIntervalSince1970: 1_796_342_400 + 3_600)  // 2026-12-04 01:00 UTC

  private func snapshot(hasBasis: Bool = true) -> WidgetSnapshot {
    WidgetSnapshot(
      updatedAt: updatedAt, safeToday: Today.lkr(665_877), overBy: nil, daysLeft: 22, provisional: false,
      openQuestions: 4, cashLastCountedOn: "2026-11-25", hasBasis: hasBasis)
  }

  @Test("written, read back equal, then deleted; each write and delete reloads the widgets")
  func roundTrip() throws {
    let directory = Today.temporaryDirectory()
    defer { try? FileManager.default.removeItem(at: directory) }
    let reloads = CallCounter()
    let writer = WidgetSnapshotWriter(directory: directory, reload: { reloads.increment() })
    try writer.save(snapshot())
    #expect(writer.read() == snapshot())
    #expect(FileManager.default.fileExists(atPath: directory.appendingPathComponent("snapshot-v1.json").path))
    try writer.delete()
    #expect(writer.read() == nil)
    try writer.delete()  // deleting again is not an error
    #expect(reloads.value == 3)
  }

  @Test("no App Group container: nothing is written and nothing reloads")
  func noContainer() throws {
    let reloads = CallCounter()
    let writer = WidgetSnapshotWriter(directory: nil, reload: { reloads.increment() })
    try writer.save(snapshot())
    try writer.delete()
    #expect(writer.read() == nil && reloads.value == 0)
  }

  @Test("the file has the contract's keys (§6), money as minor units")
  func shape() throws {
    let directory = Today.temporaryDirectory()
    defer { try? FileManager.default.removeItem(at: directory) }
    try WidgetSnapshotWriter(directory: directory, reload: {}).save(snapshot())
    let data = try Data(contentsOf: directory.appendingPathComponent(SharedFileName.snapshot))
    let object = try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
    #expect(
      Set(object.keys) == [
        "version", "updatedAt", "safeToday", "daysLeft", "provisional", "openQuestions", "cashLastCountedOn", "hasBasis",
      ])
    #expect(object["version"] as? Int == 1)
    let money = try #require(object["safeToday"] as? [String: Any])
    #expect(money["minor"] as? Int == 665_877 && money["currency"] as? String == "LKR")
  }

  @Test("a file written before hasBasis existed reads as having a basis")
  func olderFile() throws {
    let directory = Today.temporaryDirectory()
    defer { try? FileManager.default.removeItem(at: directory) }
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    let json = """
      {"version":1,"updatedAt":"2026-12-04T01:00:00.000Z","safeToday":{"minor":500,"currency":"LKR"},
       "provisional":true,"openQuestions":0}
      """
    try Data(json.utf8).write(to: directory.appendingPathComponent(SharedFileName.snapshot))
    let read = try #require(WidgetSnapshotWriter(directory: directory, reload: {}).read())
    #expect(read.hasBasis && read.overBy == nil && read.daysLeft == nil && read.cashLastCountedOn == nil)
    #expect(read.safeToday == Today.lkr(500) && read.provisional)
  }

  @Test("a corrupt file reads as none (and is removed), so the widget is never stuck")
  func corrupt() throws {
    let directory = Today.temporaryDirectory()
    defer { try? FileManager.default.removeItem(at: directory) }
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    let url = directory.appendingPathComponent(SharedFileName.snapshot)
    try Data("{".utf8).write(to: url)
    #expect(WidgetSnapshotWriter(directory: directory, reload: {}).read() == nil)
    #expect(!FileManager.default.fileExists(atPath: url.path))
  }

  @Test("the snapshot of a Home read: figure, cycle days, questions, the cash wallet's count, basis")
  func fromHome() {
    let cash = AccountSummary(
      id: "a1000000-0000-4000-8000-000000000003", kind: .cash, name: "Cash", currency: "LKR",
      systemRole: .cashWallet, isSpendable: true, balances: [Today.lkr(1)], lastCountedOn: "2026-12-01")
    let otherCash = AccountSummary(
      id: "a1000000-0000-4000-8000-000000000033", kind: .cash, name: "Tin", currency: "LKR", isSpendable: true,
      balances: [Today.lkr(1)], lastCountedOn: "2026-11-01")
    let home = Today.home(safe: Today.safe(today: 100, overBy: Today.lkr(50)), accounts: [otherCash, cash])
    let made = WidgetSnapshot(home: home, openQuestions: 3, updatedAt: updatedAt)
    #expect(made.safeToday == Today.lkr(100) && made.overBy == Today.lkr(50) && made.daysLeft == 22)
    #expect(!made.provisional && made.openQuestions == 3 && made.hasBasis)
    #expect(made.cashLastCountedOn == "2026-12-01")
    let bare = WidgetSnapshot(home: Today.home(safe: Today.safe(cycle: nil), accounts: [otherCash]), openQuestions: 0, updatedAt: updatedAt)
    #expect(bare.cashLastCountedOn == "2026-11-01" && !bare.hasBasis && bare.provisional && bare.daysLeft == nil)
  }
}

@Suite("Widget: the timeline")
struct WidgetTimelineTests {
  private let updatedAt = Date(timeIntervalSince1970: 1_796_342_400 + 3_600)  // 2026-12-04 01:00 UTC
  private let calendar = Today.utc

  private func snapshot(at date: Date? = nil, hasBasis: Bool = true, version: Int = 1) -> WidgetSnapshot {
    var made = WidgetSnapshot(
      updatedAt: date ?? updatedAt, safeToday: Today.lkr(665_877), overBy: nil, daysLeft: 22, provisional: false,
      openQuestions: 4, cashLastCountedOn: nil, hasBasis: hasBasis)
    made.version = version
    return made
  }

  @Test("updated text, coarse and calm", arguments: [
    (0, "Updated just now"), (59, "Updated just now"), (60, "Updated 1 min ago"), (59 * 60, "Updated 59 min ago"),
    (3_600, "Updated 1 hr ago"), (23 * 3_600, "Updated 23 hr ago"), (86_400, "Updated yesterday"),
    (3 * 86_400, "Updated 3 days ago"), (-120, "Updated just now"),
  ])
  func updatedText(seconds: Int, expected: String) {
    #expect(WidgetTimeline.updatedText(since: updatedAt, at: updatedAt.addingTimeInterval(TimeInterval(seconds))) == expected)
  }

  @Test("stale after 6 hours, or once the day changes; a future snapshot is not stale")
  func staleness() {
    let snap = snapshot()
    #expect(!WidgetTimeline.isStale(snap, at: updatedAt.addingTimeInterval(6 * 3_600), calendar: calendar))
    #expect(WidgetTimeline.isStale(snap, at: updatedAt.addingTimeInterval(6 * 3_600 + 1), calendar: calendar))
    let late = snapshot(at: Date(timeIntervalSince1970: 1_796_342_400 + 23 * 3_600))  // 23:00
    #expect(WidgetTimeline.isStale(late, at: late.updatedAt.addingTimeInterval(3_600 + 1), calendar: calendar))
    #expect(!WidgetTimeline.isStale(snap, at: updatedAt.addingTimeInterval(-600), calendar: calendar))
  }

  @Test("no snapshot, or another format, is the signed-out state")
  func signedOut() {
    let none = WidgetTimeline.state(nil, at: updatedAt, calendar: calendar)
    #expect(none.content == .signedOut && none.updatedText == nil && !none.isStale && none.snapshot == nil)
    #expect(WidgetTimeline.state(snapshot(version: 2), at: updatedAt, calendar: calendar).content == .signedOut)
    let entries = WidgetTimeline.entries(nil, now: updatedAt, calendar: calendar)
    #expect(entries.count == 1 && entries[0].content == .signedOut)
  }

  @Test("no basis: the widget asks for an account instead of showing Rs 0.00")
  func noBasis() {
    let state = WidgetTimeline.state(snapshot(hasBasis: false), at: updatedAt, calendar: calendar)
    #expect(state.content == .noBasis && state.updatedText == "Updated just now" && state.snapshot == nil)
  }

  @Test("entries: now, every 5 minutes for the first hour, hourly after, the exact stale moments, a day ahead")
  func entries() throws {
    let now = updatedAt.addingTimeInterval(2 * 60)
    let entries = WidgetTimeline.entries(snapshot(), now: now, calendar: calendar)
    let offsets = entries.map { Int($0.date.timeIntervalSince(updatedAt)) }
    #expect(offsets.first == 120)
    #expect(offsets == offsets.sorted() && Set(offsets).count == offsets.count)
    #expect(Array(offsets.prefix(4)) == [120, 300, 600, 900])
    #expect(offsets.contains(3_600) && offsets.contains(7_200) && !offsets.contains(3_900))
    #expect(offsets.contains(6 * 3_600 + 1))  // the moment it turns stale
    #expect(offsets.contains(23 * 3_600))  // midnight UTC after 01:00
    #expect(offsets.allSatisfy { $0 < 120 + 24 * 3_600 })
    let staleIndex = try #require(offsets.firstIndex(of: 6 * 3_600 + 1))
    #expect(!entries[staleIndex - 1].isStale && entries[staleIndex].isStale)
    #expect(entries[0].updatedText == "Updated 2 min ago" && entries[1].updatedText == "Updated 5 min ago")
    #expect(entries.allSatisfy { $0.snapshot == snapshot() })
  }

  @Test("an old snapshot gives hourly entries from now, all stale")
  func oldSnapshot() {
    let now = updatedAt.addingTimeInterval(3 * 86_400 + 1_800)
    let entries = WidgetTimeline.entries(snapshot(), now: now, calendar: calendar)
    #expect(entries.first?.date == now)
    #expect(entries.allSatisfy { $0.isStale })
    #expect(entries.count == 25)
  }
}

@Suite("Widget: the pending route")
struct PendingRouteTests {
  private let now = Date(timeIntervalSince1970: 1_796_342_400)

  @Test("Count cash leaves the route for the app; the app takes it once")
  func saveAndTake() throws {
    let directory = Today.temporaryDirectory()
    defer { try? FileManager.default.removeItem(at: directory) }
    try PendingRoute.save(PendingRoute.cashCount, directory: directory, now: now)
    let taken = PendingRoute.take(directory: directory, now: now.addingTimeInterval(5))
    #expect(taken == PendingRoute(route: "cash-count", at: now))
    #expect(PendingRoute.take(directory: directory, now: now.addingTimeInterval(6)) == nil)
  }

  @Test("an old or future-dated route is dropped, and removed")
  func expired() throws {
    let directory = Today.temporaryDirectory()
    defer { try? FileManager.default.removeItem(at: directory) }
    try PendingRoute.save(PendingRoute.questions, directory: directory, now: now)
    #expect(PendingRoute.take(directory: directory, now: now.addingTimeInterval(10 * 60 + 1)) == nil)
    #expect(!FileManager.default.fileExists(atPath: directory.appendingPathComponent(SharedFileName.pendingRoute).path))
    try PendingRoute.save(PendingRoute.questions, directory: directory, now: now)
    #expect(PendingRoute.take(directory: directory, now: now.addingTimeInterval(-60)) == nil)
  }
}

@Suite("Widget: wording")
struct WidgetTextTests {
  private func snapshot(daysLeft: Int?, provisional: Bool) -> WidgetSnapshot {
    WidgetSnapshot(
      updatedAt: .distantPast, safeToday: Today.lkr(0), overBy: nil, daysLeft: daysLeft, provisional: provisional,
      openQuestions: 0, cashLastCountedOn: nil)
  }

  @Test("the cycle line", arguments: [
    (22, false, "22 days left"), (2, false, "2 days left"), (1, false, "Last day of the cycle"),
    (nil, true, "No payday yet"), (5, true, "No payday yet"),
  ] as [(Int?, Bool, String)])
  func cycleLine(daysLeft: Int?, provisional: Bool, expected: String) {
    #expect(WidgetText.cycleLine(snapshot(daysLeft: daysLeft, provisional: provisional)) == expected)
  }

  @Test("questions and the cash count")
  func counts() {
    #expect(WidgetText.questions(0) == "No questions")
    #expect(WidgetText.questions(1) == "1 question")
    #expect(WidgetText.questions(12) == "12 questions")
    #expect(WidgetText.cashCounted(nil, today: Today.day("2026-12-04")) == "Not counted yet")
    #expect(WidgetText.cashCounted("2026-12-01", today: Today.day("2026-12-04")) == "Counted 3 days ago")
  }

  @Test("compact figures floor, never overstate", arguments: [
    (Int64(665_877), "6,658"), (Int64(999_999), "9,999"), (Int64(1_000_000), "10k"), (Int64(14_649_399), "146k"),
    (Int64(99_999_999), "999k"), (Int64(100_000_000), "1m"), (Int64(1_465_000_000), "14m"), (Int64(0), "0"),
    (Int64(-120_000), "−1,200"),
  ])
  func compact(minor: Int64, expected: String) {
    #expect(WidgetText.compactWhole(Today.lkr(minor)) == expected)
  }

  @Test("the Lock Screen line rounds the figure down, and once stale asks to open nett")
  func inline() {
    let snapshot = WidgetSnapshot(
      updatedAt: Date(timeIntervalSince1970: 0), safeToday: Today.lkr(665_899), overBy: nil, daysLeft: 12,
      provisional: false, openQuestions: 0, cashLastCountedOn: nil)
    let fresh = WidgetText.inlineLine(snapshot, isStale: false)
    #expect(fresh.text == "Rs 6,658 safe today", "6,658.99 is never shown as 6,659")
    #expect(fresh.spoken == "6,658 rupees safe to spend today")
    let stale = WidgetText.inlineLine(snapshot, isStale: true)
    #expect(stale.text == "Nett: open to update" && !stale.text.contains("safe today"))
    #expect(WidgetText.flooredToWholeMajor(Today.lkr(-1_240)) == Today.lkr(-1_300))
    #expect(WidgetText.flooredToWholeMajor(Today.lkr(-1_200)) == Today.lkr(-1_200))
    #expect(WidgetText.flooredToWholeMajor(Money(minor: 1_234, currency: "JPY")) == Money(minor: 1_234, currency: "JPY"))
  }

  @Test("a currency without cents compacts on whole units")
  func zeroDecimals() {
    #expect(WidgetText.compactWhole(Money(minor: 12_345, currency: "JPY")) == "12k")
  }
}
