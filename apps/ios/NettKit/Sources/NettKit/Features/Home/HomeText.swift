import Foundation

/// Calendar-date wording shared by Home, Questions and the widget, as the web writes it
/// (`apps/web/src/lib/format/dates.ts`): fixed English month names, formatted by hand from the
/// `YYYY-MM-DD` contract strings so no time zone can shift a date by a day. Pure.
public enum DayText {
  static let months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

  /// "Nov" for month 11.
  public static func monthName(_ month: Int) -> String {
    months.indices.contains(month - 1) ? months[month - 1] : ""
  }

  /// "30 Nov" within `today`'s year, "30 Dec 2025" otherwise. A string that is not a date is
  /// returned as it is (never crash on a server value).
  public static func shortDate(_ iso: String, today: LocalDate) -> String {
    guard let date = LocalDate(iso) else { return iso }
    let base = "\(date.day) \(monthName(date.month))"
    return date.year == today.year ? base : "\(base) \(date.year)"
  }

  /// Whole days from `from` to `to` (negative when `to` is earlier); nil when either is not a date.
  public static func daysBetween(_ from: String, _ to: LocalDate) -> Int? {
    LocalDate(from).map { $0.days(until: to) }
  }

  /// The one staleness rule for every freshness chip (D-040): more than 7 days before today.
  public static let staleAfterDays = 7

  /// True when `asOf` is more than `staleAfterDays` before `today`. A value that is not a date is
  /// not called stale (nothing to compare).
  public static func isStale(_ asOf: String, today: LocalDate) -> Bool {
    guard let days = daysBetween(asOf, today) else { return false }
    return days > staleAfterDays
  }
}

/// The hero: the Safe to spend figure and the line under it (D-039), as the web's
/// `heroSubline` and `hasSafeToSpendBasis` say it. Pure.
public enum HeroText {
  /// `Rs 146,493 left · 24 days to 26 Dec` and the qualifier shown on request.
  public struct Subline: Equatable, Sendable {
    public var facts: String
    public var detail: String
  }

  public static func subline(_ safe: SafeToSpend, today: LocalDate) -> Subline {
    guard let cycle = safe.cycle else {
      return Subline(
        facts: "\(MoneyFormatter.formatWhole(atLeastZero(safe.spendableBalance))) to spend · no payday yet",
        detail: "Shared over 30 days until Nett sees a payday.")
    }
    let late = isLate(cycle, today: today)
    return Subline(
      facts: "\(MoneyFormatter.formatWhole(atLeastZero(cycle.remaining))) left · \(timeLeft(cycle, today: today))",
      detail: late
        ? "Left of the last cycle after savings and set-asides, until money comes in."
        : "After savings and set-asides.")
  }

  /// "Over by Rs 1,200.00 today" (the owner kept this wording, 4 Dec 2026; the web follows).
  public static func overBy(_ money: Money) -> String {
    "Over by \(MoneyFormatter.format(money.magnitude)) today"
  }

  /// The colour of the "Over by" line: amber, not red (owner, 4 Dec 2026). Being over today's
  /// share calls for attention; it is not an error.
  public static let overByRole = StatusRole.warning

  /// Whether the figure has anything to stand on: a payday cycle or one place with a known balance.
  /// Without either, "Rs 0.00 safe to spend" would only say "nothing set up yet" in the loudest way.
  public static func hasBasis(_ safe: SafeToSpend, accounts: [AccountSummary]) -> Bool {
    safe.cycle != nil || accounts.contains { $0.verification?.balanceKnown == true }
  }

  /// Shown instead of the figure when there is no basis (the web's wording).
  public static let noBasis = "Add an account and your first statement, and Nett works out what’s safe to spend."

  private static func atLeastZero(_ money: Money) -> Money {
    money.minor < 0 ? .zero(money.currency) : money
  }

  private static func isLate(_ cycle: SafeToSpend.Cycle, today: LocalDate) -> Bool {
    guard let ends = LocalDate(cycle.endsOn) else { return false }
    return today > ends
  }

  private static func timeLeft(_ cycle: SafeToSpend.Cycle, today: LocalDate) -> String {
    if isLate(cycle, today: today) { return "payday is late" }
    if cycle.daysLeft <= 1 { return "1 day, ends today" }
    return "\(cycle.daysLeft) days to \(DayText.shortDate(cycle.endsOn, today: today))"
  }
}

/// Home's large title (proposed: the web has no greeting; §10.2 asks for one).
public enum GreetingText {
  /// The greeting in its two parts, so Home can move the name to its own line when the whole
  /// greeting does not fit on one (owner, UI4: never truncated). The name is the profile's display
  /// name as saved, only trimmed of surrounding spaces.
  public struct Greeting: Equatable, Sendable {
    /// "Good morning", "Good afternoon" or "Good evening".
    public let salutation: String
    /// The display name, or nil when there is none.
    public let name: String?

    /// The whole greeting on one line: "Good morning, Dilan", or "Good morning" with no name.
    public var text: String { name.map { "\(salutation), \($0)" } ?? salutation }

    /// The first line when the name moves to the next: "Good morning," ("Good morning" with no
    /// name). `lead` and `name` together say exactly what `text` says.
    public var lead: String { name == nil ? salutation : "\(salutation)," }
  }

  /// "Good morning" before 12:00, "Good afternoon" before 18:00, "Good evening" after, in the
  /// owner's time zone, with the display name when the profile has one.
  public static func parts(now: Date, timeZone: TimeZone, displayName: String?) -> Greeting {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = timeZone
    let hour = calendar.component(.hour, from: now)
    let salutation = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening"
    let name = displayName?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    return Greeting(salutation: salutation, name: name.isEmpty ? nil : name)
  }

  /// The whole greeting on one line ("Good morning, Dilan").
  public static func greeting(now: Date, timeZone: TimeZone, displayName: String?) -> String {
    parts(now: now, timeZone: timeZone, displayName: displayName).text
  }
}
