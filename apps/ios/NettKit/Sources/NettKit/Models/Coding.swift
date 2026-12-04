import Foundation

// JSON conventions of the app API (docs/ios/ARCHITECTURE.md §4.1): camelCase keys exactly as
// contracts.ts, dates 'YYYY-MM-DD' (kept as `String` in the models, `LocalDate` to compute with),
// instants ISO 8601 with an offset (decoded to `Date`).

extension JSONDecoder {
  /// A fresh decoder for app API JSON: instants accept fractional seconds of any length and any
  /// offset (`2026-11-17T09:04:00.123Z`, `2026-11-17T14:34:00+05:30`).
  public static var nett: JSONDecoder {
    let decoder = JSONDecoder()
    decoder.dateDecodingStrategy = .custom { decoder in
      let container = try decoder.singleValueContainer()
      let text = try container.decode(String.self)
      guard let date = Instant.parse(text) else {
        throw DecodingError.dataCorruptedError(
          in: container, debugDescription: "not an ISO 8601 instant with an offset: \(text)")
      }
      return date
    }
    return decoder
  }
}

extension JSONEncoder {
  /// A fresh encoder for app API JSON: instants as `2026-11-17T09:04:00.123Z` (what the server's
  /// `toISOString()` writes; see `Instant.format`), keys sorted so output is deterministic.
  public static var nett: JSONEncoder {
    let encoder = JSONEncoder()
    encoder.dateEncodingStrategy = .custom { date, encoder in
      var container = encoder.singleValueContainer()
      try container.encode(Instant.format(date))
    }
    encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
    return encoder
  }
}

/// ISO 8601 instants, parsed and written without a formatter (no locale, no shared state).
public enum Instant {
  /// Parses `YYYY-MM-DDTHH:MM:SS[.fraction](Z|±HH:MM|±HHMM|±HH)`. The offset is required: a time
  /// without one is ambiguous. A space instead of `T` is accepted (Postgres text output).
  public static func parse(_ text: String) -> Date? {
    var scanner = DigitScanner(Array(text.utf8))
    guard
      let year = scanner.number(digits: 4), scanner.skip("-"),
      let month = scanner.number(digits: 2), scanner.skip("-"),
      let day = scanner.number(digits: 2),
      scanner.skip("T") || scanner.skip("t") || scanner.skip(" "),
      let hour = scanner.number(digits: 2), scanner.skip(":"),
      let minute = scanner.number(digits: 2), scanner.skip(":"),
      let second = scanner.number(digits: 2),
      CivilDate.isValid(year: year, month: month, day: day),
      hour < 24, minute < 60, second < 60
    else { return nil }

    var nanoseconds = 0
    if scanner.skip(".") || scanner.skip(",") {
      let fraction = scanner.digits()
      guard !fraction.isEmpty else { return nil }
      // Keep nine digits (nanoseconds); further digits cannot change a Date meaningfully.
      for index in 0..<9 {
        nanoseconds = nanoseconds * 10 + (index < fraction.count ? fraction[index] : 0)
      }
    }

    guard let offsetSeconds = scanner.offset(), scanner.isAtEnd else { return nil }
    let days = CivilDate.daysFromEpoch(year: year, month: month, day: day)
    let seconds = Int64(days) * 86_400 + Int64(hour * 3_600 + minute * 60 + second) - Int64(offsetSeconds)
    return Date(timeIntervalSince1970: Double(seconds) + Double(nanoseconds) / 1_000_000_000)
  }

  /// `2026-11-17T09:04:00.123Z`: UTC with milliseconds, like JavaScript's `toISOString()`. An
  /// instant with sub-millisecond precision (Postgres keeps microseconds) is written with six
  /// digits, so a decoded instant encodes back unchanged.
  public static func format(_ date: Date) -> String {
    let totalMicroseconds = Int64((date.timeIntervalSince1970 * 1_000_000).rounded())
    let (seconds, microseconds) = floorDivide(totalMicroseconds, 1_000_000)
    let (days, secondOfDay) = floorDivide(seconds, 86_400)
    let civil = CivilDate.fromDaysFromEpoch(Int(days))
    let time = Int(secondOfDay)
    let fraction = microseconds % 1_000 == 0 ? pad(Int(microseconds / 1_000), 3) : pad(Int(microseconds), 6)
    return CivilDate.string(year: civil.year, month: civil.month, day: civil.day)
      + "T" + pad(time / 3_600, 2) + ":" + pad(time / 60 % 60, 2) + ":" + pad(time % 60, 2)
      + "." + fraction + "Z"
  }

  private static func floorDivide(_ value: Int64, _ divisor: Int64) -> (Int64, Int64) {
    let quotient = value / divisor
    let remainder = value % divisor
    return remainder < 0 ? (quotient - 1, remainder + divisor) : (quotient, remainder)
  }
}

/// A calendar date with no time and no time zone: the API's 'YYYY-MM-DD'. Models keep such fields
/// as `String`; build a `LocalDate` to compare, compute day differences or show them.
public struct LocalDate: Hashable, Comparable, Sendable, Codable, CustomStringConvertible {
  public let year: Int
  public let month: Int
  public let day: Int

  /// Nil unless the date exists (no 31 Nov, 29 Feb only in leap years).
  public init?(year: Int, month: Int, day: Int) {
    guard CivilDate.isValid(year: year, month: month, day: day) else { return nil }
    self.year = year
    self.month = month
    self.day = day
  }

  /// Parses exactly `YYYY-MM-DD`.
  public init?(_ text: String) {
    var scanner = DigitScanner(Array(text.utf8))
    guard
      let year = scanner.number(digits: 4), scanner.skip("-"),
      let month = scanner.number(digits: 2), scanner.skip("-"),
      let day = scanner.number(digits: 2), scanner.isAtEnd
    else { return nil }
    self.init(year: year, month: month, day: day)
  }

  /// The date it is at `now` in `timeZone` (the owner's time zone, from the profile).
  public init(containing now: Date, in timeZone: TimeZone) {
    let seconds = Int64((now.timeIntervalSince1970).rounded(.down)) + Int64(timeZone.secondsFromGMT(for: now))
    let days = seconds >= 0 ? seconds / 86_400 : (seconds - 86_399) / 86_400
    let civil = CivilDate.fromDaysFromEpoch(Int(days))
    year = civil.year
    month = civil.month
    day = civil.day
  }

  public init(from decoder: any Decoder) throws {
    let container = try decoder.singleValueContainer()
    let text = try container.decode(String.self)
    guard let date = LocalDate(text) else {
      throw DecodingError.dataCorruptedError(in: container, debugDescription: "not a YYYY-MM-DD date: \(text)")
    }
    self = date
  }

  public func encode(to encoder: any Encoder) throws {
    var container = encoder.singleValueContainer()
    try container.encode(description)
  }

  /// `2026-12-04`.
  public var description: String { CivilDate.string(year: year, month: month, day: day) }

  /// Year, month and day only: pass to a `Calendar` in the owner's time zone.
  public var dateComponents: DateComponents { DateComponents(year: year, month: month, day: day) }

  /// Days since 1970-01-01.
  public var daysSinceEpoch: Int { CivilDate.daysFromEpoch(year: year, month: month, day: day) }

  /// This date moved by `days` (negative moves back).
  public func adding(days: Int) -> LocalDate {
    let civil = CivilDate.fromDaysFromEpoch(daysSinceEpoch + days)
    // A civil date computed from a day count always exists.
    return LocalDate(year: civil.year, month: civil.month, day: civil.day)!
  }

  /// Whole days from this date to `other` (positive when `other` is later).
  public func days(until other: LocalDate) -> Int { other.daysSinceEpoch - daysSinceEpoch }

  public static func < (lhs: LocalDate, rhs: LocalDate) -> Bool { lhs.daysSinceEpoch < rhs.daysSinceEpoch }
}

/// Proleptic Gregorian date arithmetic on integers (Howard Hinnant's days-from-civil algorithms).
enum CivilDate {
  static func isLeap(_ year: Int) -> Bool { year % 4 == 0 && (year % 100 != 0 || year % 400 == 0) }

  static func daysIn(year: Int, month: Int) -> Int {
    switch month {
    case 2: isLeap(year) ? 29 : 28
    case 4, 6, 9, 11: 30
    default: 31
    }
  }

  static func isValid(year: Int, month: Int, day: Int) -> Bool {
    (1...9_999).contains(year) && (1...12).contains(month) && day >= 1 && day <= daysIn(year: year, month: month)
  }

  static func daysFromEpoch(year: Int, month: Int, day: Int) -> Int {
    let shiftedYear = month <= 2 ? year - 1 : year
    let era = (shiftedYear >= 0 ? shiftedYear : shiftedYear - 399) / 400
    let yearOfEra = shiftedYear - era * 400
    let dayOfYear = (153 * (month > 2 ? month - 3 : month + 9) + 2) / 5 + day - 1
    let dayOfEra = yearOfEra * 365 + yearOfEra / 4 - yearOfEra / 100 + dayOfYear
    return era * 146_097 + dayOfEra - 719_468
  }

  static func fromDaysFromEpoch(_ days: Int) -> (year: Int, month: Int, day: Int) {
    let shifted = days + 719_468
    let era = (shifted >= 0 ? shifted : shifted - 146_096) / 146_097
    let dayOfEra = shifted - era * 146_097
    let yearOfEra = (dayOfEra - dayOfEra / 1_460 + dayOfEra / 36_524 - dayOfEra / 146_096) / 365
    let dayOfYear = dayOfEra - (365 * yearOfEra + yearOfEra / 4 - yearOfEra / 100)
    let monthIndex = (5 * dayOfYear + 2) / 153
    let day = dayOfYear - (153 * monthIndex + 2) / 5 + 1
    let month = monthIndex < 10 ? monthIndex + 3 : monthIndex - 9
    return (yearOfEra + era * 400 + (month <= 2 ? 1 : 0), month, day)
  }

  static func string(year: Int, month: Int, day: Int) -> String {
    pad(year, 4) + "-" + pad(month, 2) + "-" + pad(day, 2)
  }
}

private func pad(_ value: Int, _ width: Int) -> String {
  let digits = String(value)
  return digits.count >= width ? digits : String(repeating: "0", count: width - digits.count) + digits
}

/// Reads ASCII digits and punctuation from UTF-8 bytes, left to right.
private struct DigitScanner {
  private let bytes: [UInt8]
  private var index = 0

  init(_ bytes: [UInt8]) { self.bytes = bytes }

  var isAtEnd: Bool { index == bytes.count }

  /// Exactly `digits` ASCII digits as a number.
  mutating func number(digits count: Int) -> Int? {
    guard index + count <= bytes.count else { return nil }
    var value = 0
    for byte in bytes[index..<index + count] {
      guard let digit = Self.digit(byte) else { return nil }
      value = value * 10 + digit
    }
    index += count
    return value
  }

  /// Every ASCII digit from here on, as numbers.
  mutating func digits() -> [Int] {
    var result: [Int] = []
    while index < bytes.count, let digit = Self.digit(bytes[index]) {
      result.append(digit)
      index += 1
    }
    return result
  }

  /// Consumes `character` when it is next.
  mutating func skip(_ character: Character) -> Bool {
    guard index < bytes.count, let ascii = character.asciiValue, bytes[index] == ascii else { return false }
    index += 1
    return true
  }

  /// `Z` (0) or `±HH`, `±HH:MM`, `±HHMM` as seconds east of UTC.
  mutating func offset() -> Int? {
    if skip("Z") || skip("z") { return 0 }
    let sign: Int
    if skip("+") {
      sign = 1
    } else if skip("-") {
      sign = -1
    } else {
      return nil
    }
    guard let hours = number(digits: 2), hours <= 23 else { return nil }
    var minutes = 0
    if !isAtEnd {
      _ = skip(":")
      guard let value = number(digits: 2), value <= 59 else { return nil }
      minutes = value
    }
    return sign * (hours * 3_600 + minutes * 60)
  }

  private static func digit(_ byte: UInt8) -> Int? {
    (48...57).contains(byte) ? Int(byte - 48) : nil
  }
}

/// A coding key from any string; used by the hand-written coding of tagged unions.
struct AnyCodingKey: CodingKey, ExpressibleByStringLiteral {
  let stringValue: String
  var intValue: Int? { nil }

  init(stringValue: String) { self.stringValue = stringValue }
  init?(intValue: Int) { nil }
  init(stringLiteral value: String) { stringValue = value }
}

/// Helpers for tagged unions (`{ "type": "categorize", ... }`): read the tag, write the tag, and
/// carry unknown variants as their whole JSON object.
enum TaggedCoding {
  static func tag(_ key: AnyCodingKey, in decoder: any Decoder) throws -> String {
    try decoder.container(keyedBy: AnyCodingKey.self).decode(String.self, forKey: key)
  }

  static func container(_ decoder: any Decoder) throws -> KeyedDecodingContainer<AnyCodingKey> {
    try decoder.container(keyedBy: AnyCodingKey.self)
  }

  /// Starts the variant's object with its tag; the caller adds the fields.
  static func container(
    _ encoder: any Encoder, tag key: AnyCodingKey, _ value: String
  ) throws -> KeyedEncodingContainer<AnyCodingKey> {
    var container = encoder.container(keyedBy: AnyCodingKey.self)
    try container.encode(value, forKey: key)
    return container
  }

  /// The whole object of a variant this app version does not know.
  static func unknown(_ decoder: any Decoder) throws -> JSONObject {
    try decoder.singleValueContainer().decode(JSONObject.self)
  }

  static func encodeUnknown(_ object: JSONObject, to encoder: any Encoder) throws {
    var container = encoder.singleValueContainer()
    try container.encode(object)
  }
}
