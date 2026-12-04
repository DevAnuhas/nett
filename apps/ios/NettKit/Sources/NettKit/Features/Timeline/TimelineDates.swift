import Foundation

/// The Timeline's date range, as the web's From / To (`DateRangeFilter`): purchase dates, which are
/// calendar days in the owner's time zone. Either end may be open.
public enum TimelineDates {
  /// The chip: `1–30 Nov`, `28 Nov – 3 Dec`, `1 Dec 2025 – 31 Jan 2026` (the web's `formatPeriod`,
  /// as Spending shows a period), `From 1 Nov` / `Until 30 Nov` for an open end; nil for none.
  public static func label(from: LocalDate?, to: LocalDate?, today: LocalDate) -> String? {
    switch (from, to) {
    case (let from?, let to?): PlacesFormat.period(from: from.description, to: to.description, today: today)
    case (let from?, nil): "From \(DayText.shortDate(from.description, today: today))"
    case (nil, let to?): "Until \(DayText.shortDate(to.description, today: today))"
    case (nil, nil): nil
    }
  }

  /// VoiceOver: `dates 1 to 30 Nov` (a dash is not read as "to").
  static func spoken(_ label: String) -> String {
    "dates " + label.replacingOccurrences(of: " – ", with: " to ").replacingOccurrences(of: "–", with: " to ")
  }
}

/// What the Dates… sheet holds: both ends, never after today, From never after To. Moving one end
/// past the other moves the other with it (as Calendar does with an event's start and end), so
/// every choice the pickers allow is a valid range.
public struct TimelineDatesDraft: Equatable, Sendable {
  public private(set) var from: LocalDate
  public private(set) var to: LocalDate
  public let today: LocalDate

  /// Starts at the range already chosen, else this month so far (the 1st to today), as Spending's
  /// "Choose dates" does. An open end takes that default.
  public init(from: LocalDate?, to: LocalDate?, today: LocalDate) {
    self.today = today
    let end = min(to ?? today, today)
    let monthStart = LocalDate(year: end.year, month: end.month, day: 1) ?? end
    self.to = end
    self.from = min(from ?? monthStart, end)
  }

  /// A later From than To moves To up to it; never after today.
  public mutating func setFrom(_ date: LocalDate) {
    from = min(date, today)
    if to < from { to = from }
  }

  /// An earlier To than From moves From down to it; never after today.
  public mutating func setTo(_ date: LocalDate) {
    to = min(date, today)
    if from > to { from = to }
  }

  /// The sheet's button names what it shows: `Show 1–30 Nov`.
  public var buttonTitle: String {
    "Show \(PlacesFormat.period(from: from.description, to: to.description, today: today))"
  }
}
