import Foundation

/// One moment of the Safe to spend widget: what the extension draws at `date`.
public struct WidgetEntryState: Equatable, Sendable {
  public enum Content: Equatable, Sendable {
    /// No snapshot: signed out, or never opened since installing.
    case signedOut
    /// Signed in, but nothing to stand on yet (no cycle, no known balance).
    case noBasis
    case figure(WidgetSnapshot)
  }

  public var date: Date
  public var content: Content
  /// Older than 6 hours, or from another day: drawn muted with "Open nett to update".
  public var isStale: Bool
  /// "Updated 5 min ago"; nil when signed out.
  public var updatedText: String?

  /// The snapshot behind the entry, whatever it shows.
  public var snapshot: WidgetSnapshot? {
    if case .figure(let snapshot) = content { snapshot } else { nil }
  }
}

/// The widget's timeline, worked out from the snapshot alone (I-008). Pure, with the clock and the
/// calendar passed in.
public enum WidgetTimeline {
  /// After this the figure is stale (§6).
  public static let staleAfter: TimeInterval = 6 * 60 * 60
  /// Entries every 5 minutes for the first hour (so "Updated n min ago" stays near), then hourly.
  static let minuteStep: TimeInterval = 5 * 60
  static let hourStep: TimeInterval = 60 * 60
  /// How far ahead one timeline reaches; WidgetKit asks again at its end.
  static let horizon: TimeInterval = 24 * 60 * 60

  /// Stale after 6 hours, or once the day has changed (proposed: "today" is then yesterday's).
  /// A snapshot from the future (clock changes) is not stale.
  public static func isStale(_ snapshot: WidgetSnapshot, at date: Date, calendar: Calendar) -> Bool {
    let age = date.timeIntervalSince(snapshot.updatedAt)
    guard age > 0 else { return false }
    return age > staleAfter || !calendar.isDate(snapshot.updatedAt, inSameDayAs: date)
  }

  /// "Updated just now", "Updated 12 min ago", "Updated 3 hr ago", "Updated 2 days ago".
  public static func updatedText(since updatedAt: Date, at date: Date) -> String {
    let seconds = max(0, Int(date.timeIntervalSince(updatedAt)))
    switch seconds {
    case ..<60: return "Updated just now"
    case ..<3_600: return "Updated \(seconds / 60) min ago"
    case ..<86_400: return "Updated \(seconds / 3_600) hr ago"
    default:
      let days = seconds / 86_400
      return days == 1 ? "Updated yesterday" : "Updated \(days) days ago"
    }
  }

  /// The state at `date` for a snapshot as read from the App Group (nil = none, or another format).
  public static func state(_ snapshot: WidgetSnapshot?, at date: Date, calendar: Calendar) -> WidgetEntryState {
    guard let snapshot, snapshot.version == WidgetSnapshot.currentVersion else {
      return WidgetEntryState(date: date, content: .signedOut, isStale: false, updatedText: nil)
    }
    return WidgetEntryState(
      date: date, content: snapshot.hasBasis ? .figure(snapshot) : .noBasis,
      isStale: isStale(snapshot, at: date, calendar: calendar),
      updatedText: updatedText(since: snapshot.updatedAt, at: date))
  }

  /// The entries from `now`: every 5 minutes to an hour after the update, then hourly, plus the
  /// exact moments it turns stale (6 hours, the next midnight), up to a day ahead. Signed out: one
  /// entry (the app reloads the widgets when it writes a snapshot).
  public static func entries(_ snapshot: WidgetSnapshot?, now: Date, calendar: Calendar) -> [WidgetEntryState] {
    guard let snapshot, snapshot.version == WidgetSnapshot.currentVersion else {
      return [state(nil, at: now, calendar: calendar)]
    }
    let end = now.addingTimeInterval(horizon)
    var dates: Set<Date> = [now]
    var step = snapshot.updatedAt
    while step < end {
      let next = step.timeIntervalSince(snapshot.updatedAt) < hourStep ? minuteStep : hourStep
      step = step.addingTimeInterval(next)
      if step > now, step < end { dates.insert(step) }
    }
    let staleAt = snapshot.updatedAt.addingTimeInterval(staleAfter + 1)
    if staleAt > now, staleAt < end { dates.insert(staleAt) }
    if let midnight = calendar.nextDate(
      after: snapshot.updatedAt, matching: DateComponents(hour: 0, minute: 0, second: 0), matchingPolicy: .nextTime),
      midnight > now, midnight < end
    {
      dates.insert(midnight)
    }
    return dates.sorted().map { state(snapshot, at: $0, calendar: calendar) }
  }
}

/// Where a widget or the share extension asks the app to go next time it opens
/// (`pending-route.json`, §6). The shell reads it once with `take()` when the app becomes active.
public struct PendingRoute: Codable, Sendable, Equatable {
  /// "cash-count", "questions" or "import/<id>".
  public var route: String
  public var at: Date

  public init(route: String, at: Date) {
    self.route = route
    self.at = at
  }

  public static let cashCount = "cash-count"
  public static let questions = "questions"
  /// A route older than this is ignored (the tap was long ago; opening a sheet now would surprise).
  public static let expiresAfter: TimeInterval = 10 * 60

  /// Writes `route` for the app (from `CountCashIntent`).
  public static func save(_ route: String, directory: URL, now: Date = .now) throws {
    try store(directory).write(PendingRoute(route: route, at: now))
  }

  /// Reads and deletes the pending route; nil when there is none or it has expired.
  public static func take(directory: URL, now: Date = .now) -> PendingRoute? {
    let store = store(directory)
    guard let pending = store.read() else { return nil }
    try? store.delete()
    let age = now.timeIntervalSince(pending.at)
    return age >= 0 && age <= expiresAfter ? pending : nil
  }

  static func store(_ directory: URL) -> SharedFileStore<PendingRoute> {
    SharedFileStore(directory: directory, fileName: SharedFileName.pendingRoute)
  }
}

/// The widget's words (proposed wording; the web has no widget). Pure.
public enum WidgetText {
  public static let title = "Safe to spend"
  public static let signedOut = "Open nett and sign in to see what’s safe to spend."
  public static let noBasis = "Add an account in nett to see what’s safe to spend."
  public static let staleHint = "Open nett to update"

  /// "22 days left", "Last day", "No payday yet" (the cycle line under the figure).
  public static func cycleLine(_ snapshot: WidgetSnapshot) -> String {
    guard let daysLeft = snapshot.daysLeft, !snapshot.provisional else { return "No payday yet" }
    return daysLeft <= 1 ? "Last day of the cycle" : "\(daysLeft) days left"
  }

  /// "3 questions", "1 question", "No questions".
  public static func questions(_ count: Int) -> String {
    switch count {
    case ...0: "No questions"
    case 1: "1 question"
    default: "\(count) questions"
    }
  }

  /// "Counted 3 days ago" / "Not counted yet", as Home's cash chip says it.
  public static func cashCounted(_ lastCountedOn: String?, today: LocalDate) -> String {
    guard let lastCountedOn else { return "Not counted yet" }
    return HomeAccounts.counted(lastCountedOn, today: today).label
  }

  /// The Lock Screen's one line (`accessoryInline`) and what VoiceOver says. The figure is in whole
  /// units rounded down, never up (it must never overstate what is safe); once stale the line asks
  /// to open nett instead of repeating an old "safe today".
  public static func inlineLine(_ snapshot: WidgetSnapshot, isStale: Bool) -> (text: String, spoken: String) {
    if isStale { return ("nett: open to update", "nett: open to update") }
    let floored = flooredToWholeMajor(snapshot.safeToday)
    return ("\(MoneyFormatter.formatWhole(floored)) safe today", "\(floored.spokenDescription) safe to spend today")
  }

  /// Whole major units toward minus infinity: Rs 6,658.99 → Rs 6,658; −Rs 12.40 → −Rs 13.
  public static func flooredToWholeMajor(_ money: Money) -> Money {
    var unit: Int64 = 1
    for _ in 0..<max(0, MoneyFormatter.exponent(money.currency)) { unit *= 10 }
    let rest = money.minor % unit
    let floored = rest < 0 ? money.minor - rest - unit : money.minor - rest
    return Money(minor: floored, currency: money.currency)
  }

  /// A figure for the smallest widget: whole units, never rounded up (it must never overstate
  /// what is safe): "6,658", then "146k", then "14m". No currency symbol.
  public static func compactWhole(_ money: Money) -> String {
    var unit: UInt64 = 1
    for _ in 0..<max(0, MoneyFormatter.exponent(money.currency)) { unit *= 10 }
    let whole = money.minor.magnitude / unit
    let sign = money.minor < 0 ? MoneyFormatter.minus : ""
    switch whole {
    case ..<10_000: return sign + MoneyFormatter.grouped(whole)
    case ..<1_000_000: return "\(sign)\(whole / 1_000)k"
    default: return "\(sign)\(whole / 1_000_000)m"
    }
  }
}
