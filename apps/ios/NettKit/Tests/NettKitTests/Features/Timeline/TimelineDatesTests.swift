import Foundation
import Testing
@testable import NettKit

@Suite("Timeline: the date range")
struct TimelineDatesTests {
  /// Synthetic days around the sample "today", 4 Dec 2026.
  private enum Day {
    static let today = LocalDate(year: 2026, month: 12, day: 4)!
    static func nov(_ day: Int, _ year: Int = 2026) -> LocalDate { LocalDate(year: year, month: 11, day: day)! }
    static func dec(_ day: Int, _ year: Int = 2026) -> LocalDate { LocalDate(year: year, month: 12, day: day)! }
  }

  @Test("the chip reads like the web's period, with an open end said in words")
  func labels() {
    let today = Day.today
    #expect(TimelineDates.label(from: Day.nov(1), to: Day.nov(30), today: today) == "1–30 Nov")
    #expect(TimelineDates.label(from: Day.nov(28), to: Day.dec(3), today: today) == "28 Nov – 3 Dec")
    #expect(
      TimelineDates.label(from: Day.dec(28, 2025), to: LocalDate(year: 2026, month: 1, day: 3), today: today)
        == "28 Dec 2025 – 3 Jan 2026")
    #expect(TimelineDates.label(from: Day.nov(1, 2025), to: Day.nov(30, 2025), today: today) == "1–30 Nov 2025")
    #expect(TimelineDates.label(from: Day.nov(5), to: Day.nov(5), today: today) == "5 Nov")
    #expect(TimelineDates.label(from: Day.nov(1), to: nil, today: today) == "From 1 Nov")
    #expect(TimelineDates.label(from: nil, to: Day.nov(30, 2025), today: today) == "Until 30 Nov 2025")
    #expect(TimelineDates.label(from: nil, to: nil, today: today) == nil)
  }

  @Test("VoiceOver hears the dash as \"to\"")
  func spoken() {
    #expect(TimelineDates.spoken("1–30 Nov") == "dates 1 to 30 Nov")
    #expect(TimelineDates.spoken("28 Nov – 3 Dec") == "dates 28 Nov to 3 Dec")
    #expect(TimelineDates.spoken("From 1 Nov") == "dates From 1 Nov")
  }

  @Test("the sheet starts at the chosen range, else this month so far")
  func draftDefaults() {
    let fresh = TimelineDatesDraft(from: nil, to: nil, today: Day.today)
    #expect(fresh.from == Day.dec(1) && fresh.to == Day.today)
    #expect(fresh.buttonTitle == "Show 1–4 Dec")
    let chosen = TimelineDatesDraft(from: Day.nov(1), to: Day.nov(30), today: Day.today)
    #expect(chosen.from == Day.nov(1) && chosen.to == Day.nov(30))
    let openStart = TimelineDatesDraft(from: nil, to: Day.nov(20), today: Day.today)
    #expect(openStart.from == Day.nov(1) && openStart.to == Day.nov(20))
    let openEnd = TimelineDatesDraft(from: Day.nov(15), to: nil, today: Day.today)
    #expect(openEnd.from == Day.nov(15) && openEnd.to == Day.today)
    let onTheFirst = TimelineDatesDraft(from: nil, to: nil, today: Day.dec(1))
    #expect(onTheFirst.from == Day.dec(1) && onTheFirst.to == Day.dec(1) && onTheFirst.buttonTitle == "Show 1 Dec")
  }

  @Test("a range that reaches past today is brought back to today")
  func draftFromTheFuture() {
    let draft = TimelineDatesDraft(from: Day.dec(10), to: Day.dec(31), today: Day.today)
    #expect(draft.from == Day.today && draft.to == Day.today)
  }

  @Test("no end goes past today, and moving one end past the other moves the other")
  func draftClamps() {
    var draft = TimelineDatesDraft(from: Day.nov(1), to: Day.nov(30), today: Day.today)
    draft.setTo(Day.dec(25))
    #expect(draft.to == Day.today)
    draft.setFrom(LocalDate(year: 2027, month: 1, day: 1)!)
    #expect(draft.from == Day.today && draft.to == Day.today)
    draft.setFrom(Day.nov(10))
    draft.setTo(Day.nov(2))
    #expect(draft.from == Day.nov(2) && draft.to == Day.nov(2))
    draft.setTo(Day.nov(20))
    draft.setFrom(Day.nov(25))
    #expect(draft.from == Day.nov(25) && draft.to == Day.nov(25))
    #expect(draft.buttonTitle == "Show 25 Nov")
  }
}
