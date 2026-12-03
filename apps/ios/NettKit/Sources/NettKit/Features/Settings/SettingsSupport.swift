import Foundation

extension APIError {
  /// What to show for an error a `NettAPI` call threw: nil for a cancelled task (never an error
  /// to the person), the `APIError`'s words, and nett's side for anything else (never raw).
  public static func userMessage(for error: any Error) -> String? {
    if error is CancellationError { return nil }
    if let urlError = error as? URLError, urlError.code == .cancelled { return nil }
    return (error as? APIError ?? .server("")).userMessage
  }
}

/// Dates in Settings, the way the web writes them: "today", "yesterday", then `DayText`'s short
/// date ("3 Dec", "3 Dec 2025"), and "9:15 AM". Instants are read in `timeZone`; the clock is
/// passed in.
public struct SettingsDates: Sendable {
  public var now: Date
  public var timeZone: TimeZone

  public init(now: Date, timeZone: TimeZone = .current) {
    self.now = now
    self.timeZone = timeZone
  }

  public func day(_ date: Date) -> String {
    let today = LocalDate(containing: now, in: timeZone)
    let day = LocalDate(containing: date, in: timeZone)
    switch day.days(until: today) {
    case 0: return "today"
    case 1: return "yesterday"
    default: return DayText.shortDate(day.description, today: today)
    }
  }

  /// "9:15 AM" (ICU keeps the time and AM together with a narrow no-break space).
  public func time(_ date: Date) -> String {
    date.formatted(
      Date.FormatStyle(locale: Locale(identifier: "en_US_POSIX"), timeZone: timeZone)
        .hour(.defaultDigits(amPM: .abbreviated)).minute())
  }

  /// "today, 9:15 AM".
  public func dayAndTime(_ date: Date) -> String { "\(day(date)), \(time(date))" }

  /// "just now", "5 minutes ago", "2 hours ago", else the day.
  public func relative(_ date: Date) -> String {
    let seconds = now.timeIntervalSince(date)
    if seconds < 60 { return "just now" }
    let minutes = Int(seconds / 60)
    if minutes < 60 { return minutes == 1 ? "1 minute ago" : "\(minutes) minutes ago" }
    let hours = minutes / 60
    if hours < 24 { return hours == 1 ? "1 hour ago" : "\(hours) hours ago" }
    return day(date)
  }
}
