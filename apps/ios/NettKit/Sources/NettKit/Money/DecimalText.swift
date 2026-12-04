import Foundation

/// A decimal number as typed in a `.decimalPad` field, which shows the region's decimal separator:
/// `35.4554` on an English iPhone, `35,4554` on a German or Sri Lankan-Tamil one. Before parsing,
/// the region's mark becomes "." and the other mark is read as digit grouping, so a comma-decimal
/// price can never be read as 10,000 times itself (the money review's #1).
///
/// Grouping is accepted only in threes (`1,234.5`, `1.234,5`, `1 234,5`); anything else that is
/// not plain digits and one decimal mark is refused (nil), never guessed.
public enum DecimalText {
  /// The decimal separator `.decimalPad` shows for `locale`: "," where the region uses one, else ".".
  public static func separator(for locale: Locale) -> Character {
    locale.decimalSeparator == "," ? "," : "."
  }

  /// The current region's separator (the views pass this to the drafts).
  public static var currentSeparator: Character { separator(for: .current) }

  /// Spaces used as digit grouping (`1 234,5` in French, with a no-break or narrow no-break space).
  static let spaces: Set<Character> = [" ", "\u{00A0}", "\u{202F}"]

  /// `text` trimmed, its grouping removed and its decimal mark written as ".": `1.234,5` with "," →
  /// `1234.5`. Nil when there is more than one decimal mark, when grouping is not in threes, or
  /// when grouping appears after the decimal mark. Digits and signs are left for the caller to judge.
  public static func normalized(_ text: String, decimalSeparator: Character) -> String? {
    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
    let grouping: Set<Character> = spaces.union([decimalSeparator == "," ? "." : ","])
    let parts = trimmed.split(separator: decimalSeparator, omittingEmptySubsequences: false)
    guard parts.count <= 2 else { return nil }
    guard let whole = ungrouped(String(parts[0]), grouping: grouping) else { return nil }
    guard parts.count == 2 else { return whole }
    let fraction = String(parts[1])
    guard !fraction.contains(where: { grouping.contains($0) }) else { return nil }
    return "\(whole).\(fraction)"
  }

  /// A plain number (`2.5`, from `PlanWording.formatScaled`) as the region writes it: `2,5` with ",".
  /// What a field shows must parse back unchanged.
  public static func localized(_ plain: String, decimalSeparator: Character) -> String {
    decimalSeparator == "." ? plain : plain.replacingOccurrences(of: ".", with: String(decimalSeparator))
  }

  /// `1,234,567` → `1234567`; nil unless every group after the first has exactly three characters
  /// and the first has one to three (one grouping character throughout).
  private static func ungrouped(_ whole: String, grouping: Set<Character>) -> String? {
    let used = Set(whole.filter { grouping.contains($0) })
    guard let mark = used.first else { return whole }
    guard used.count == 1 else { return nil }
    let groups = whole.split(separator: mark, omittingEmptySubsequences: false)
    guard let first = groups.first, (1...3).contains(first.count),
      groups.dropFirst().allSatisfy({ $0.count == 3 })
    else { return nil }
    return groups.joined()
  }
}
