import Foundation

// Days for the first-day pickers (Track from, Start over).

extension LocalDate {
  /// The first of this date's month: the default first day Nett counts (the server's
  /// `trackFromDefault`).
  public var firstOfMonth: LocalDate {
    // Day 1 of a month that exists always exists.
    LocalDate(year: year, month: month, day: 1)!
  }

  /// Noon of this date in `timeZone`. A date picker set to that zone shows it as this date; noon is
  /// clear of any daylight-saving gap at either end of the day.
  public func noon(in timeZone: TimeZone) -> Date {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = timeZone
    var components = dateComponents
    components.hour = 12
    return calendar.date(from: components)
      ?? Date(timeIntervalSince1970: TimeInterval(daysSinceEpoch) * 86_400 + 43_200)
  }
}
