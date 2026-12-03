import Foundation

/// "This cycle" at a glance (the web's `spendingSummary` + `SpendingSection`): spent, what is left,
/// and the few categories that matter, with a bar only where there is a cap. Integer percentages,
/// no floating point near money. Pure.
public struct CycleSummary: Hashable, Sendable {
  public struct Row: Hashable, Sendable, Identifiable {
    public struct Cap: Hashable, Sendable {
      public var limit: Money
      /// 0...100 of the cap used (clamped).
      public var percent: Int
      public var over: Bool

      /// "Of a Rs 20,000.00 cap" / "Over the Rs 20,000.00 cap".
      public var text: String {
        "\(over ? "Over the" : "Of a") \(MoneyFormatter.format(limit)) cap"
      }
    }

    /// The category's id (`SpendingReport.Group.key`).
    public var id: String
    public var label: String
    public var total: Money
    public var count: Int
    public var cap: Cap?
  }

  /// "Since 26 Nov".
  public var since: String
  public var spent: Money
  /// What is left of the cycle (the hero's `cycle.remaining`, never below zero); nil without a cycle.
  public var remaining: Money?
  public var rows: [Row]
  /// Categories not shown.
  public var more: Int

  /// "2 more categories in the timeline"; nil when none are hidden.
  public var moreText: String? {
    more == 0 ? nil : "\(more) more \(more == 1 ? "category" : "categories") in the timeline"
  }

  /// When nothing was spent yet (the web's wording).
  public static let nothingSpent = "Nothing spent yet. Purchases appear here as your SMS alerts arrive."

  public static func make(
    _ report: SpendingReport, cycle: SafeToSpend.Cycle?, today: LocalDate, limit: Int = 4
  ) -> CycleSummary {
    // Largest first; ties keep the server's order (the web sorts stably).
    let spending = report.groups.enumerated().filter { $0.element.total.minor > 0 }
      .sorted { ($1.element.total.minor, $0.offset) < ($0.element.total.minor, $1.offset) }
      .map(\.element)
    let rows = spending.prefix(limit).map { group in
      Row(id: group.key, label: group.label, total: group.total, count: group.count, cap: cap(group))
    }
    let remaining = cycle.map { $0.remaining.minor < 0 ? Money.zero($0.remaining.currency) : $0.remaining }
    return CycleSummary(
      since: "Since \(DayText.shortDate(report.from, today: today))", spent: report.total, remaining: remaining,
      rows: Array(rows), more: max(0, spending.count - rows.count))
  }

  static func cap(_ group: SpendingReport.Group) -> Row.Cap? {
    guard let limit = group.cap, limit.minor > 0 else { return nil }
    return Row.Cap(
      limit: limit, percent: percent(group.total.minor, of: limit.minor),
      over: group.total.minor > limit.minor)
  }

  /// floor(part × 100 / whole), clamped to 0...100. Amounts are safe integers (< 2^53), so
  /// part × 100 always fits in Int64; a larger (impossible) input falls back to dividing first.
  static func percent(_ part: Int64, of whole: Int64) -> Int {
    guard whole > 0, part > 0 else { return 0 }
    guard part < whole else { return 100 }
    let (product, overflow) = part.multipliedReportingOverflow(by: 100)
    return overflow ? Int(part / max(1, whole / 100)) : Int(product / whole)
  }
}
