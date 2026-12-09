import Foundation

/// Words for timeline rows, ported from the web so both say the same thing:
///
/// - `title` / `isBankReference`: D-044, `apps/web/src/lib/timeline/row-title.ts`;
/// - `subtitle` / `placePart`: D-043, `apps/web/src/lib/timeline/subtitle.ts`;
/// - `dayHeading` / `period`: `apps/web/src/lib/format/dates.ts` (fixed English names, no
///   time-zone conversion of calendar dates; short dates are `DayText`'s). The day heading
///   abbreviates the weekday ("Mon 1 Dec", docs/ios/ARCHITECTURE.md §10.2; the web writes
///   "Monday").
public enum TimelineText {
  // MARK: - Titles (D-044)

  /// Codes banks print around a reference number (docs/bank-formats.md).
  static let bankCodes: Set<String> = ["IB", "CEFT", "CHG", "CHGS", "INT", "PD", "TO", "SET", "QUA", "CHRG"]

  /// A bare bank reference: a run of 6+ digits, and every other piece digits or a bank code.
  public static func isBankReference(_ text: String) -> Bool {
    let pieces = pieces(of: text.precomposedStringWithCompatibilityMapping)
    return pieces.contains { $0.count >= 6 && isASCIIDigits($0) }
      && pieces.allSatisfy { isASCIIDigits($0) || bankCodes.contains($0.uppercased()) }
  }

  /// The row title: the merchant, else the description; a bare bank reference is replaced by
  /// what nett knows ("Bank fee", "Interest", "Transfer to <own place>"), else kept as printed.
  /// `ownPlaces` are the names of the owner's places; nil when they could not be loaded.
  public static func title(
    merchant: String?, description: String, kind: TxnKind, counterpartLabel: String, ownPlaces: [String]?
  ) -> String {
    let raw = merchant ?? description
    guard isBankReference(raw) else { return raw }
    return knownTitle(kind: kind, counterpartLabel: counterpartLabel, ownPlaces: ownPlaces) ?? raw
  }

  public static func title(for item: TransactionListItem, ownPlaces: [String]?) -> String {
    title(
      merchant: item.merchant, description: item.description, kind: item.kind,
      counterpartLabel: item.counterpartLabel, ownPlaces: ownPlaces)
  }

  public static func title(for detail: TransactionDetail, ownPlaces: [String]?) -> String {
    title(
      merchant: detail.merchant, description: detail.description, kind: detail.kind,
      counterpartLabel: detail.counterpartLabel, ownPlaces: ownPlaces)
  }

  /// "Recorded as <raw>" under a plain title (D-044), or nil when the title is the raw text.
  public static func recordedAs(for detail: TransactionDetail, title: String) -> String? {
    let raw = detail.merchant ?? detail.description
    return title == raw ? nil : "Recorded as \(raw)"
  }

  private static func knownTitle(kind: TxnKind, counterpartLabel: String, ownPlaces: [String]?) -> String? {
    if kind == .fee || counterpartLabel == "Bank fees" { return "Bank fee" }
    if kind == .interest || counterpartLabel == "Interest" { return "Interest" }
    guard kind == .transfer, let ownPlaces else { return nil }
    for (prefix, word) in [("To ", "to"), ("From ", "from")] where counterpartLabel.hasPrefix(prefix) {
      let place = String(counterpartLabel.dropFirst(prefix.count))
      if !place.isEmpty, ownPlaces.contains(place) { return "Transfer \(word) \(place)" }
    }
    return nil
  }

  // MARK: - Subtitles (D-043)

  /// The parts that add a word to the title and the parts before them, joined with ", "; nil when
  /// none does. A part is kept whole (names are never cut); plurals count as their singular.
  public static func subtitle(title: String, parts: [String?]) -> String? {
    var said = Set(words(of: title))
    var kept: [String] = []
    for part in parts {
      guard let part else { continue }
      let partWords = words(of: part)
      if partWords.allSatisfy({ said.contains($0) }) { continue }
      kept.append(part.trimmingCharacters(in: .whitespacesAndNewlines))
      said.formUnion(partWords)
    }
    return kept.isEmpty ? nil : kept.joined(separator: ", ")
  }

  /// The place's name, except on that place's own timeline (`scopedTo`), where it is the heading.
  public static func placePart(_ account: NamedRef?, scopedTo: String?) -> String? {
    guard let account, account.id != scopedTo else { return nil }
    return account.name
  }

  /// A list row's subtitle: counterpart, then place (left out when the list is scoped to it).
  public static func subtitle(for item: TransactionListItem, title: String, scopedTo: String?) -> String? {
    subtitle(title: title, parts: [item.counterpartLabel, placePart(item.account, scopedTo: scopedTo)])
  }

  static func words(of text: String) -> [String] {
    pieces(of: text.precomposedStringWithCompatibilityMapping.lowercased(with: Locale(identifier: "en")))
      .map(singular)
  }

  /// "fees" -> "fee"; words of three UTF-16 units or fewer and "ss" endings are left alone.
  static func singular(_ word: String) -> String {
    word.utf16.count > 3 && word.hasSuffix("s") && !word.hasSuffix("ss") ? String(word.dropLast()) : word
  }

  /// Runs of letters, marks and numbers (`/[\p{L}\p{M}\p{N}]+/gu`).
  static func pieces(of text: String) -> [String] {
    var pieces: [String] = []
    var current = String.UnicodeScalarView()
    for scalar in text.unicodeScalars {
      if isWordScalar(scalar) {
        current.append(scalar)
      } else if !current.isEmpty {
        pieces.append(String(current))
        current = String.UnicodeScalarView()
      }
    }
    if !current.isEmpty { pieces.append(String(current)) }
    return pieces
  }

  private static func isWordScalar(_ scalar: Unicode.Scalar) -> Bool {
    switch scalar.properties.generalCategory {
    case .uppercaseLetter, .lowercaseLetter, .titlecaseLetter, .modifierLetter, .otherLetter,
      .nonspacingMark, .spacingMark, .enclosingMark,
      .decimalNumber, .letterNumber, .otherNumber:
      true
    default:
      false
    }
  }

  /// ASCII 0-9 only (JavaScript's `\d`).
  private static func isASCIIDigits(_ text: String) -> Bool {
    !text.isEmpty && text.utf8.allSatisfy { (0x30...0x39).contains($0) }
  }

  // MARK: - Dates (short dates and staleness are `DayText`'s, shared with Home)

  static let weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]

  /// `DayText.shortDate` for a `LocalDate`: "30 Nov", "30 Dec 2025".
  static func shortDate(_ date: LocalDate, today: LocalDate) -> String {
    DayText.shortDate(date.description, today: today)
  }

  /// A timeline section: "Today", "Yesterday", "Tomorrow", else "Mon 1 Dec" ("Wed 31 Dec 2025" in
  /// another year).
  public static func dayHeading(_ date: LocalDate, today: LocalDate) -> String {
    switch date.days(until: today) {
    case 0: return "Today"
    case 1: return "Yesterday"
    case -1: return "Tomorrow"
    default: return "\(weekday(of: date)) \(shortDate(date, today: today))"
    }
  }

  /// "Mon" for a date (1970-01-01 was a Thursday).
  static func weekday(of date: LocalDate) -> String {
    let index = ((date.daysSinceEpoch + 4) % 7 + 7) % 7
    return weekdays[index]
  }

  /// A statement period: "1–30 Nov", "1 Aug – 30 Nov", "1 Dec 2025 – 31 Jan 2026".
  public static func period(start: LocalDate, end: LocalDate, today: LocalDate) -> String {
    if start == end { return shortDate(start, today: today) }
    let showYear = start.year != today.year || end.year != start.year
    if start.year == end.year && start.month == end.month {
      return "\(start.day)–\(end.day) \(DayText.monthName(end.month))\(showYear ? " \(end.year)" : "")"
    }
    if start.year == end.year && !showYear {
      return "\(start.day) \(DayText.monthName(start.month)) – \(end.day) \(DayText.monthName(end.month))"
    }
    return "\(start.day) \(DayText.monthName(start.month)) \(start.year) – \(end.day) \(DayText.monthName(end.month)) \(end.year)"
  }

  /// `period` for API date strings; nil when either is missing or malformed.
  public static func period(start: String?, end: String?, today: LocalDate) -> String? {
    guard let start = start.flatMap(LocalDate.init), let end = end.flatMap(LocalDate.init) else { return nil }
    return period(start: start, end: end, today: today)
  }

  // MARK: - An empty place

  /// An empty Timeline opened for one place: "Nothing in Cash yet", "Nothing with Ama yet",
  /// "Nothing in Groceries yet" (proposed; "No transactions match" was wrong when nothing but the
  /// place narrows the rows).
  public static func emptyTitle(_ place: TimelineScope) -> String {
    switch place.kind {
    case .account, .category: "Nothing in \(place.name) yet"
    case .person: "Nothing with \(place.name) yet"
    }
  }

  /// What would fill it (proposed).
  public static func emptyDescription(_ place: TimelineScope) -> String {
    switch place.kind {
    case .account: "Its SMS alerts and imported statements appear here, newest first."
    case .person: "Money you share with \(place.name) appears here, newest first."
    case .category: "Payments filed as \(place.name) appear here, newest first."
    }
  }

  /// "2:34 PM" for an instant in the owner's time zone (en-US, as the web's `formatTime`).
  public static func time(_ instant: Date, timeZone: TimeZone) -> String {
    var style = Date.FormatStyle(date: .omitted, time: .shortened, locale: Locale(identifier: "en_US"))
    style.timeZone = timeZone
    return instant.formatted(style)
  }
}

/// What a list says when a refresh failed and the rows it had stay on screen (Timeline, Questions):
/// one sentence, with the way forward.
public enum RefreshText {
  public static let failed = "Couldn't refresh. Pull down to try again."
}
