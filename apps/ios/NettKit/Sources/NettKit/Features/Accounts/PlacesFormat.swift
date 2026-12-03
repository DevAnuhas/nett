import Foundation

/// Words for dates and counts on the Accounts, Cash count, Spending, People, Plan and Rules screens:
/// ports of the web's `apps/web/src/lib/format/dates.ts` and `stale.ts`. Fixed English month names
/// and no time-zone maths on calendar dates, so the phone says exactly what the web says.
public enum PlacesFormat {
  static let months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
  static let weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]

  /// A freshness date turns stale (amber) when it is more than this many days before today (D-040).
  public static let staleAfterDays = 7

  /// `30 Nov` in today's year, `30 Dec 2025` otherwise (web `formatShortDate`).
  public static func shortDate(_ date: LocalDate, today: LocalDate) -> String {
    let base = "\(date.day) \(months[date.month - 1])"
    return date.year == today.year ? base : "\(base) \(date.year)"
  }

  /// `shortDate` for an API date string; a string that is not `YYYY-MM-DD` is shown as it is.
  public static func shortDate(_ iso: String, today: LocalDate) -> String {
    LocalDate(iso).map { shortDate($0, today: today) } ?? iso
  }

  /// `Today`, `Yesterday`, `Tomorrow`, else `Monday 30 Nov` (web `dayHeading`).
  public static func dayHeading(_ iso: String, today: LocalDate) -> String {
    guard let date = LocalDate(iso) else { return iso }
    switch date.days(until: today) {
    case 0: return "Today"
    case 1: return "Yesterday"
    case -1: return "Tomorrow"
    default: return "\(weekday(date)) \(shortDate(date, today: today))"
    }
  }

  /// `Sunday` ... `Saturday`. 1 Jan 1970 was a Thursday.
  public static func weekday(_ date: LocalDate) -> String {
    let index = ((date.daysSinceEpoch + 4) % 7 + 7) % 7
    return weekdays[index]
  }

  /// A statement or report period: `1–30 Nov`, `1 Aug – 30 Nov`, `1 Dec 2025 – 31 Jan 2026`
  /// (web `formatPeriod`).
  public static func period(from: String, to: String, today: LocalDate) -> String {
    guard let start = LocalDate(from), let end = LocalDate(to) else { return "\(from) – \(to)" }
    if start == end { return shortDate(start, today: today) }
    let showYear = start.year != today.year || end.year != start.year
    if start.year == end.year, start.month == end.month {
      return "\(start.day)–\(end.day) \(months[end.month - 1])" + (showYear ? " \(end.year)" : "")
    }
    if start.year == end.year, !showYear {
      return "\(start.day) \(months[start.month - 1]) – \(end.day) \(months[end.month - 1])"
    }
    return "\(start.day) \(months[start.month - 1]) \(start.year) – \(end.day) \(months[end.month - 1]) \(end.year)"
  }

  /// `1st`, `2nd`, `3rd`, `4th`, `11th`, `12th`, `13th`, `21st`, `22nd`, `23rd`.
  public static func ordinal(_ number: Int) -> String {
    let lastTwo = number % 100
    if (11...13).contains(lastTwo) { return "\(number)th" }
    switch number % 10 {
    case 1: return "\(number)st"
    case 2: return "\(number)nd"
    case 3: return "\(number)rd"
    default: return "\(number)th"
    }
  }

  /// `1 payment`, `3 payments`, `0 payments`.
  public static func count(_ number: Int, _ singular: String, _ plural: String) -> String {
    "\(number) \(number == 1 ? singular : plural)"
  }

  /// True when `iso` is more than `staleAfterDays` days before today (web `isStale`).
  public static func isStale(_ iso: String, today: LocalDate) -> Bool {
    guard let date = LocalDate(iso) else { return false }
    return date.days(until: today) > staleAfterDays
  }

  /// The calendar date an instant falls on in `timeZone` (rules' last hit, an undo time).
  public static func localDate(_ instant: Date, in timeZone: TimeZone) -> LocalDate {
    LocalDate(containing: instant, in: timeZone)
  }
}

/// A form's refusal, in the words the screen shows (the web's messages where it has one).
public struct PlacesProblem: Error, Hashable, Sendable {
  public let message: String

  public init(_ message: String) { self.message = message }
}
