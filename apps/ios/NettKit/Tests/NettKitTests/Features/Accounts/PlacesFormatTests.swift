import Foundation
import Testing
@testable import NettKit

@Suite("Places: dates and counts in the web's words")
struct PlacesFormatTests {
  private let today = LocalDate("2026-12-04")!

  @Test("short dates of date values match DayText")
  func shortDates() {
    #expect(PlacesFormat.shortDate(LocalDate("2026-11-30")!, today: today) == "30 Nov")
    #expect(PlacesFormat.shortDate(LocalDate("2025-12-30")!, today: today) == DayText.shortDate("2025-12-30", today: today))
  }

  @Test("day headings say Today, Yesterday, Tomorrow, else the weekday and date")
  func dayHeadings() {
    #expect(PlacesFormat.dayHeading("2026-12-04", today: today) == "Today")
    #expect(PlacesFormat.dayHeading("2026-12-03", today: today) == "Yesterday")
    #expect(PlacesFormat.dayHeading("2026-12-05", today: today) == "Tomorrow")
    #expect(PlacesFormat.dayHeading("2026-11-30", today: today) == "Monday 30 Nov")
    #expect(PlacesFormat.dayHeading("1970-01-01", today: today) == "Thursday 1 Jan 1970")
  }

  @Test("weekdays are right on both sides of the epoch")
  func weekdays() {
    #expect(PlacesFormat.weekday(LocalDate("2026-12-04")!) == "Friday")
    #expect(PlacesFormat.weekday(LocalDate("1969-12-31")!) == "Wednesday")
    #expect(PlacesFormat.weekday(LocalDate("2000-02-29")!) == "Tuesday")
  }

  @Test("periods collapse a month, drop this year, and spell out years when they differ")
  func periods() {
    #expect(PlacesFormat.period(from: "2026-11-01", to: "2026-11-30", today: today) == "1–30 Nov")
    #expect(PlacesFormat.period(from: "2026-08-01", to: "2026-11-30", today: today) == "1 Aug – 30 Nov")
    #expect(PlacesFormat.period(from: "2025-12-01", to: "2026-01-31", today: today) == "1 Dec 2025 – 31 Jan 2026")
    #expect(PlacesFormat.period(from: "2025-11-01", to: "2025-11-30", today: today) == "1–30 Nov 2025")
    #expect(PlacesFormat.period(from: "2026-11-05", to: "2026-11-05", today: today) == "5 Nov")
  }

  @Test("ordinals handle the teens", arguments: [
    (1, "1st"), (2, "2nd"), (3, "3rd"), (4, "4th"), (11, "11th"), (12, "12th"), (13, "13th"), (21, "21st"),
    (22, "22nd"), (23, "23rd"), (25, "25th"), (31, "31st"), (111, "111th"),
  ])
  func ordinals(number: Int, expected: String) {
    #expect(PlacesFormat.ordinal(number) == expected)
  }

  @Test("counts pick singular only for one")
  func counts() {
    #expect(PlacesFormat.count(0, "payment", "payments") == "0 payments")
    #expect(PlacesFormat.count(1, "payment", "payments") == "1 payment")
    #expect(PlacesFormat.count(12, "payment", "payments") == "12 payments")
  }

  @Test("a cancelled call shows nothing; any other failure is an APIError")
  func failures() async {
    #expect(placesFailure(CancellationError()) == nil)
    #expect(placesFailure(APIError.offline) == .offline)
    #expect(placesFailure(URLError(.badURL))?.isRetryable == true, "a non-API error is reported as .server")
    let task = Task {
      withUnsafeCurrentTask { $0?.cancel() }
      return placesFailure(APIError.offline)
    }
    #expect(await task.value == nil, "inside a cancelled task, nothing is shown")
  }

  @Test("writes report a failure as an APIError, and a cancellation as one too (views drop it)")
  func placesCallErrors() async {
    do {
      _ = try await placesCall { () async throws -> Int in throw CancellationError() }
      Issue.record("expected a throw")
    } catch {
      #expect(error == .offline)
    }
    do {
      _ = try await placesCall { () async throws -> Int in throw APIError.conflict("x") }
      Issue.record("expected a throw")
    } catch {
      #expect(error == .conflict("x"))
    }
  }

  @Test("an instant's local date follows the time zone")
  func localDates() throws {
    let instant = Date(timeIntervalSince1970: 1_796_329_800)  // 2026-12-03 20:30 UTC, 02:00 the next day in Colombo
    let colombo = try #require(TimeZone(identifier: "Asia/Colombo"))
    #expect(PlacesFormat.localDate(instant, in: .gmt).description == "2026-12-03")
    #expect(PlacesFormat.localDate(instant, in: colombo).description == "2026-12-04")
  }

  @Test("the sample's today is 3 Dec 2026")
  func sampleToday() {
    #expect(PlacesFormat.sampleToday.description == "2026-12-03")
  }
}
