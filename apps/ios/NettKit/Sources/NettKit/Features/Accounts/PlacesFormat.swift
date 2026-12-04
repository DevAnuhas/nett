import Foundation

/// Words for dates and counts on the Accounts, Cash count, Spending, People, Plan and Rules screens
/// that Home's `DayText` does not already give: ports of the web's `apps/web/src/lib/format/dates.ts`
/// (`dayHeading`, `formatPeriod`). Short dates and staleness come from `DayText`, so every screen
/// says them identically. Fixed English month names, no time-zone maths on calendar dates.
public enum PlacesFormat {
  static let weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]

  /// `30 Nov` / `30 Dec 2025` for a date value (`DayText.shortDate` takes the API's strings).
  public static func shortDate(_ date: LocalDate, today: LocalDate) -> String {
    DayText.shortDate(date.description, today: today)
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
    let startMonth = DayText.monthName(start.month)
    let endMonth = DayText.monthName(end.month)
    if start.year == end.year, start.month == end.month {
      return "\(start.day)–\(end.day) \(endMonth)" + (showYear ? " \(end.year)" : "")
    }
    if start.year == end.year, !showYear { return "\(start.day) \(startMonth) – \(end.day) \(endMonth)" }
    return "\(start.day) \(startMonth) \(start.year) – \(end.day) \(endMonth) \(end.year)"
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

  /// The calendar date an instant falls on in `timeZone` (rules' last hit, an undo time).
  public static func localDate(_ instant: Date, in timeZone: TimeZone) -> LocalDate {
    LocalDate(containing: instant, in: timeZone)
  }

  /// Today on this phone (its time zone stands in for the owner's, which only Home loads).
  public static func today(now: Date = Date(), timeZone: TimeZone = .current) -> LocalDate {
    LocalDate(containing: now, in: timeZone)
  }

  /// The sample data's today (3 Dec 2026 in Colombo), for previews and tests.
  public static var sampleToday: LocalDate {
    today(now: SampleData.now, timeZone: TimeZone(identifier: SampleData.timeZoneIdentifier) ?? .gmt)
  }
}

/// A form's refusal, in the words the screen shows (the web's messages where it has one).
public struct PlacesProblem: Error, Hashable, Sendable {
  public let message: String

  public init(_ message: String) { self.message = message }
}

/// What to show for a failed call: nothing when the caller's own task was cancelled (a view went
/// away, a newer read replaced this one: `LiveNettAPI` reports that as `CancellationError`), else
/// the `APIError` (anything else is a client bug, reported as `.server`).
func placesFailure(_ error: any Error) -> APIError? {
  if error is CancellationError || Task.isCancelled { return nil }
  return (error as? APIError) ?? .server(String(describing: error))
}

/// Runs a write and reports a failure as an `APIError` (the protocol's calls throw untyped). Runs
/// on the caller's actor. A cancelled write still throws (`.offline`, the request may not have
/// arrived); views drop errors caught in a cancelled task (`placesFailure` / `Task.isCancelled`),
/// so a cancellation is never shown.
func placesCall<Value>(
  isolation: isolated (any Actor)? = #isolation, _ body: () async throws -> Value
) async throws(APIError) -> Value {
  do {
    return try await body()
  } catch {
    throw placesFailure(error) ?? .offline
  }
}
