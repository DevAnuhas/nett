import Foundation
import Testing
@testable import NettKit

@Suite("Home: dates, the hero subline and the greeting")
struct HomeTextTests {
  private let today = Today.day("2026-12-04")

  // MARK: DayText

  @Test("short dates drop the year only within this year", arguments: [
    ("2026-11-30", "30 Nov"), ("2026-01-01", "1 Jan"), ("2025-12-30", "30 Dec 2025"), ("2027-02-01", "1 Feb 2027"),
  ])
  func shortDate(iso: String, expected: String) {
    #expect(DayText.shortDate(iso, today: today) == expected)
  }

  @Test("a value that is not a date is shown as it came, never a crash")
  func shortDateGarbage() {
    #expect(DayText.shortDate("soon", today: today) == "soon")
    #expect(DayText.shortDate("2026-02-30", today: today) == "2026-02-30")
    #expect(DayText.daysBetween("nope", today) == nil)
  }

  @Test("stale means more than 7 days before today, on the day boundary", arguments: [
    ("2026-11-27", false), ("2026-11-26", true), ("2026-12-04", false), ("2026-12-10", false), ("garbage", false),
  ])
  func staleness(asOf: String, stale: Bool) {
    #expect(DayText.isStale(asOf, today: today) == stale)
  }

  // MARK: Hero subline (D-039)

  @Test("two facts in whole rupees: what is left and the days to payday")
  func sublineFacts() {
    let subline = HeroText.subline(Today.safe(cycle: Today.cycle(endsOn: "2026-12-25", daysLeft: 22, remaining: 14_649_350)), today: today)
    #expect(subline.facts == "Rs 146,494 left · 22 days to 25 Dec")
    #expect(subline.detail == "After savings and set-asides.")
  }

  @Test("the last day says it ends today")
  func sublineLastDay() {
    let subline = HeroText.subline(Today.safe(cycle: Today.cycle(endsOn: "2026-12-04", daysLeft: 1)), today: today)
    #expect(subline.facts.hasSuffix("· 1 day, ends today"))
  }

  @Test("past payday the cycle says payday is late, with its own qualifier")
  func sublineLate() {
    let subline = HeroText.subline(Today.safe(cycle: Today.cycle(endsOn: "2026-12-01", daysLeft: 1)), today: today)
    #expect(subline.facts.hasSuffix("· payday is late"))
    #expect(subline.detail == "Left of the last cycle after savings and set-asides, until money comes in.")
  }

  @Test("overspent shows Rs 0 left, never a negative")
  func sublineOverspent() {
    let subline = HeroText.subline(Today.safe(cycle: Today.cycle(remaining: -1_250_000)), today: today)
    #expect(subline.facts.hasPrefix("Rs 0 left ·"))
  }

  @Test("no payday yet: the spendable balance shared over 30 days")
  func sublineProvisional() {
    let subline = HeroText.subline(Today.safe(cycle: nil, spendable: 1_840_049), today: today)
    #expect(subline.facts == "Rs 18,400 to spend · no payday yet")
    #expect(subline.detail == "Shared over 30 days until Nett sees a payday.")
    let negative = HeroText.subline(Today.safe(cycle: nil, spendable: -500), today: today)
    #expect(negative.facts == "Rs 0 to spend · no payday yet")
  }

  @Test("over budget names the exact amount")
  func overBy() {
    #expect(HeroText.overBy(Today.lkr(120_050)) == "Over by Rs 1,200.50 today")
    #expect(HeroText.overBy(Today.lkr(-120_050)) == "Over by Rs 1,200.50 today")
  }

  @Test("over today's share is amber (warning), not red (owner, 4 Dec 2026)")
  func overByIsAmber() {
    #expect(HeroText.overByRole == .warning)
  }

  @Test("the figure needs a cycle or one known balance")
  func basis() {
    let noCycle = Today.safe(cycle: nil)
    #expect(!HeroText.hasBasis(noCycle, accounts: []))
    #expect(!HeroText.hasBasis(noCycle, accounts: [Today.bank(known: false)]))
    #expect(HeroText.hasBasis(noCycle, accounts: [Today.bank(known: true)]))
    #expect(HeroText.hasBasis(Today.safe(), accounts: []))
    let cash = AccountSummary(
      id: "a1000000-0000-4000-8000-000000000003", kind: .cash, name: "Cash", currency: "LKR", isSpendable: true,
      balances: [Today.lkr(100)])
    // Cash has no verification: it does not count as a statement-known balance (as on the web).
    #expect(!HeroText.hasBasis(noCycle, accounts: [cash]))
  }

  // MARK: Greeting

  @Test("the greeting follows the owner's clock, with the name when there is one", arguments: [
    (5, "Good morning, Dilan"), (11, "Good morning, Dilan"), (12, "Good afternoon, Dilan"), (17, "Good afternoon, Dilan"),
    (18, "Good evening, Dilan"), (23, "Good evening, Dilan"),
  ])
  func greeting(hour: Int, expected: String) {
    let colombo = TimeZone(identifier: "Asia/Colombo")!
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = colombo
    let now = calendar.date(from: DateComponents(year: 2026, month: 12, day: 4, hour: hour, minute: 30))!
    #expect(GreetingText.greeting(now: now, timeZone: colombo, displayName: "Dilan") == expected)
  }

  @Test("no name, or a blank one, greets without it")
  func greetingWithoutName() {
    let utc = TimeZone(identifier: "UTC")!
    let morning = Date(timeIntervalSince1970: 1_796_342_400 + 8 * 3_600)  // 2026-12-04 08:00 UTC
    #expect(GreetingText.greeting(now: morning, timeZone: utc, displayName: nil) == "Good morning")
    #expect(GreetingText.greeting(now: morning, timeZone: utc, displayName: "   ") == "Good morning")
    #expect(GreetingText.parts(now: morning, timeZone: utc, displayName: "  ").name == nil)
  }

  @Test("the two lines say what the one line says, the saved name untouched but for its outer spaces")
  func greetingParts() {
    let utc = TimeZone(identifier: "UTC")!
    let evening = Date(timeIntervalSince1970: 1_796_342_400 + 19 * 3_600)  // 2026-12-04 19:00 UTC
    let named = GreetingText.parts(
      now: evening, timeZone: utc, displayName: "  Sampleperson Withaverylong-Syntheticname  ")
    #expect(named.salutation == "Good evening")
    #expect(named.name == "Sampleperson Withaverylong-Syntheticname")
    #expect(named.text == "Good evening, Sampleperson Withaverylong-Syntheticname")
    #expect(named.lead == "Good evening,")
    #expect(named.lead + " " + (named.name ?? "") == named.text)

    let unnamed = GreetingText.parts(now: evening, timeZone: utc, displayName: nil)
    #expect(unnamed.text == "Good evening")
    #expect(unnamed.lead == "Good evening")
  }
}
