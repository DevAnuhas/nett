import Foundation

/// The bank and wallet picker's search, badges and words: a port of the web's
/// `apps/web/src/lib/institutions/filter.ts` and `components/institutions/picker-copy.ts` (D-050).
/// Pure.
public enum InstitutionSearch {
  /// The picker's words for banks or wallets.
  public struct Copy: Hashable, Sendable {
    /// The field's label: `Bank` / `Wallet`.
    public let label: String
    /// The search field's prompt: `Search banks` / `Search wallets`.
    public let search: String
    /// The list's title and the placeholder before anything is chosen.
    public let choose: String
    /// The empty search result's noun: `bank` / `wallet`.
    let noun: String

    /// `No bank matches “zzz”.`
    public func none(_ query: String) -> String { "No \(noun) matches “\(query)”." }
  }

  public static func copy(_ kind: InstitutionKind) -> Copy {
    kind == .wallet
      ? Copy(label: "Wallet", search: "Search wallets", choose: "Choose a wallet", noun: "wallet")
      : Copy(label: "Bank", search: "Search banks", choose: "Choose a bank", noun: "bank")
  }

  /// What nett reads for an institution, in the picker's words. An unknown value says `Manual`:
  /// a badge never overclaims (D-050).
  public static func badge(_ support: InstitutionSupport) -> String {
    switch support {
    case .smsAndStatements: "SMS + statements"
    case .statements: "Statements"
    default: "Manual"
    }
  }

  /// VoiceOver for a row: `Commercial Bank of Ceylon, COMBANK, SMS + statements` (web option name).
  public static func accessibilityLabel(_ institution: InstitutionView) -> String {
    "\(institution.name), \(institution.shortCode), \(badge(institution.support))"
  }

  /// The options every typed word starts a word of (name, short code or alias), best first: an
  /// exact short code, then names that begin with the query, then the rest, each in list order
  /// (web `filterInstitutions`).
  public static func filter(_ options: [InstitutionView], query: String) -> [InstitutionView] {
    let typed = words(query)
    guard !typed.isEmpty else { return options }
    return options.enumerated()
      .filter { _, option in
        let hay = haystack(option)
        return typed.allSatisfy { word in hay.contains { $0.hasPrefix(word) } }
      }
      .map { index, option in (option: option, index: index, rank: rank(option, typed)) }
      .sorted { ($0.rank, $0.index) < ($1.rank, $1.index) }
      .map(\.option)
  }

  /// Lower case, no accents or apostrophes, `&` read as `and`, split at anything that is not a
  /// letter or a digit (web `words`).
  public static func words(_ text: String) -> [String] {
    let folded = text.decomposedStringWithCompatibilityMapping.unicodeScalars
      .filter { !isMark($0) }
      .reduce(into: "") { $0.unicodeScalars.append($1) }
      .lowercased()
      .replacingOccurrences(of: "'", with: "")
      .replacingOccurrences(of: "\u{2019}", with: "")
      .replacingOccurrences(of: "&", with: " and ")
    return folded.split { !($0.isLetter || $0.isNumber) }.map(String.init)
  }

  private static func isMark(_ scalar: Unicode.Scalar) -> Bool {
    switch scalar.properties.generalCategory {
    case .nonspacingMark, .spacingMark, .enclosingMark: true
    default: false
    }
  }

  private static func haystack(_ option: InstitutionView) -> [String] {
    words(option.name) + words(option.shortCode) + option.aliases.flatMap(words)
  }

  /// 0: the short code exactly; 1: the name starts with the query, word by word; 2: any other match.
  private static func rank(_ option: InstitutionView, _ query: [String]) -> Int {
    if words(option.shortCode) == query { return 0 }
    let name = words(option.name)
    let startsName = query.enumerated().allSatisfy { index, word in
      index < name.count && name[index].hasPrefix(word)
    }
    return startsName ? 1 : 2
  }
}
