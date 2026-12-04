import Foundation
import Testing

@testable import NettKit

@Suite("Settings: Track from, worded as the web words it")
struct TrackFromTextTests {
  let today = LocalDate(year: 2026, month: 12, day: 3)!

  @Test("the line names the day, with Nett capitalised; the year only when it is not this one")
  func line() {
    #expect(TrackFromText.line("2026-11-01", today: today) == "Nett starts counting from 1 Nov")
    #expect(TrackFromText.line("2025-12-01", today: today) == "Nett starts counting from 1 Dec 2025")
  }

  @Test("with no day, the web's wording for everything counting")
  func everything() {
    #expect(TrackFromText.line(nil, today: today) == "Nett counts everything you've added. Pick a day to start counting from.")
    #expect(TrackFromText.rowValue(nil, today: today) == "Everything")
  }

  @Test("the button names its outcome; the row shows the day")
  func labels() {
    #expect(TrackFromText.saveTitle(LocalDate(year: 2026, month: 11, day: 1)!, today: today) == "Count from 1 Nov")
    #expect(TrackFromText.rowValue("2026-08-01", today: today) == "1 Aug")
    #expect(TrackFromText.pickerLabel == "Start counting from")
    #expect(
      TrackFromText.explanation
        == "Statements and SMS from before this day are left out. A new date applies to what arrives from now on.")
  }

  @Test("no new line says nett in lower case")
  func capitalised() {
    let lines = [
      TrackFromText.line("2026-11-01", today: today), TrackFromText.line(nil, today: today),
      TrackFromText.explanation, TrackFromText.pickerLabel,
    ]
    #expect(lines.allSatisfy { !$0.contains("nett") })
  }

  @Test("the first of the month, any month")
  func firstOfMonth() {
    #expect(today.firstOfMonth.description == "2026-12-01")
    #expect(LocalDate(year: 2028, month: 2, day: 29)!.firstOfMonth.description == "2028-02-01")
  }

  @Test(
    "noon in a zone is the same day in that zone, daylight saving or not",
    arguments: ["Asia/Colombo", "America/Santiago", "Pacific/Kiritimati", "America/Los_Angeles", "UTC"])
  func noon(_ identifier: String) throws {
    let zone = try #require(TimeZone(identifier: identifier))
    for text in ["2026-03-08", "2026-04-05", "2026-09-06", "2026-11-01", "2026-12-31"] {
      let day = try #require(LocalDate(text))
      #expect(LocalDate(containing: day.noon(in: zone), in: zone) == day, "\(text) in \(identifier)")
    }
  }
}

@Suite("Settings: the Track from editor")
@MainActor
struct TrackFromModelTests {
  /// 3 Dec 2026, 05:00 UTC: 10:30 in Colombo.
  let now = SampleData.now

  func profile(trackFrom: String?, timeZone: String = "Asia/Colombo") -> ProfileView {
    var profile = Shell.profile(trackFrom: trackFrom)
    profile.timeZone = timeZone
    return profile
  }

  @Test("starts on the saved day, or on the first of this month when there is none")
  func start() {
    let saved = TrackFromModel(profile: profile(trackFrom: "2026-08-01"), now: now) { _ in Shell.profile() }
    #expect(saved.selection.description == "2026-08-01")
    #expect(saved.line == "Nett starts counting from 1 Aug")
    let none = TrackFromModel(profile: profile(trackFrom: nil), now: now) { _ in Shell.profile() }
    #expect(none.selection.description == "2026-12-01")
    #expect(none.line == "Nett counts everything you've added. Pick a day to start counting from.")
  }

  @Test("today is the owner's: late on 2 Dec in UTC is already 3 Dec in Colombo")
  func ownersToday() throws {
    let lateUTC = try Date("2026-12-02T20:00:00Z", strategy: .iso8601)
    #expect(TrackFromModel(profile: profile(trackFrom: nil), now: lateUTC) { _ in Shell.profile() }.today.description == "2026-12-03")
    let model = TrackFromModel(profile: profile(trackFrom: nil, timeZone: "America/Los_Angeles"), now: lateUTC) { _ in
      Shell.profile()
    }
    #expect(model.today.description == "2026-12-02")
  }

  @Test("on the first setup step the line names the day Continue will save, never everything")
  func onboardingLine() {
    let model = TrackFromModel(profile: profile(trackFrom: nil), now: now, countsSuggestedWhenUnset: true) { _ in
      Shell.profile()
    }
    #expect(model.line == "Nett starts counting from 1 Dec")
  }

  @Test("nothing to save on the saved day or after today; the button names the day picked")
  func canSave() {
    let model = TrackFromModel(profile: profile(trackFrom: "2026-11-01"), now: now) { _ in Shell.profile() }
    #expect(!model.canSave)
    model.selection = LocalDate(year: 2026, month: 12, day: 4)!
    #expect(!model.canSave)
    model.selection = LocalDate(year: 2026, month: 12, day: 3)!
    #expect(model.canSave)
    #expect(model.saveTitle == "Count from 3 Dec")
  }

  @Test("saving sends only the day, takes the server's answer and bumps the haptic")
  func save() async throws {
    let source = ProfileSource(profile(trackFrom: nil))
    let model = TrackFromModel(profile: profile(trackFrom: nil), now: now) { try source.update($0) }
    model.selection = LocalDate(year: 2026, month: 10, day: 15)!
    let saved = try #require(await model.saveSelection())
    #expect(source.trackFroms == ["2026-10-15"])
    #expect(source.patches.isEmpty)
    #expect(saved.trackFrom == "2026-10-15")
    #expect(model.trackFrom == "2026-10-15" && model.saves == 1 && !model.canSave)
    #expect(model.line == "Nett starts counting from 15 Oct")
  }

  @Test("a failed save keeps the day picked and says why")
  func failure() async {
    let source = ProfileSource(profile(trackFrom: nil))
    source.failWrites(true)
    let model = TrackFromModel(profile: profile(trackFrom: nil), now: now) { try source.update($0) }
    #expect(await model.saveSelection() == nil)
    #expect(model.message == APIError.offline.userMessage)
    #expect(model.trackFrom == nil && model.selection.description == "2026-12-01" && model.saves == 0)
  }

  @Test("the server refusing a day is said in its words")
  func refused() async throws {
    let api = MockNettAPI(now: now)
    let model = TrackFromModel(profile: try await api.me(), now: now.addingTimeInterval(86_400 * 2)) {
      try await api.updateMe($0)
    }
    model.selection = LocalDate(year: 2026, month: 12, day: 5)!
    #expect(await model.saveSelection() == nil)
    #expect(model.message == "nett can start counting today or earlier, not later")
  }

  @Test("a fresher profile moves the saved day, and the picker unless it was moved")
  func replace() {
    let model = TrackFromModel(profile: profile(trackFrom: nil), now: now) { _ in Shell.profile() }
    model.replace(with: profile(trackFrom: "2026-12-01"))
    #expect(model.trackFrom == "2026-12-01" && model.selection.description == "2026-12-01")
    model.selection = LocalDate(year: 2026, month: 9, day: 9)!
    model.replace(with: profile(trackFrom: "2026-11-01"))
    #expect(model.trackFrom == "2026-11-01" && model.selection.description == "2026-09-09")
  }
}
