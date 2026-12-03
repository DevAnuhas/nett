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

/// Dates in Settings, the way the web writes them (formatShortDate, formatTime): "today",
/// "yesterday", "3 Dec", "3 Dec 2025", and "9:15 AM". The clock and the zone are passed in.
public struct SettingsDates: Sendable {
  public var now: Date
  public var timeZone: TimeZone
  public var locale: Locale

  public init(now: Date, timeZone: TimeZone = .current, locale: Locale = Locale(identifier: "en_GB")) {
    self.now = now
    self.timeZone = timeZone
    self.locale = locale
  }

  private var calendar: Calendar {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = timeZone
    calendar.locale = locale
    return calendar
  }

  public func day(_ date: Date) -> String {
    let calendar = calendar
    let days = calendar.dateComponents(
      [.day], from: calendar.startOfDay(for: date), to: calendar.startOfDay(for: now)
    ).day ?? 0
    if days == 0 { return "today" }
    if days == 1 { return "yesterday" }
    var style = Date.FormatStyle(locale: locale, calendar: calendar, timeZone: timeZone).day().month(.abbreviated)
    if calendar.component(.year, from: date) != calendar.component(.year, from: now) {
      style = style.year()
    }
    return date.formatted(style)
  }

  public func time(_ date: Date) -> String {
    date.formatted(
      Date.FormatStyle(locale: Locale(identifier: "en_US_POSIX"), calendar: calendar, timeZone: timeZone)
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
