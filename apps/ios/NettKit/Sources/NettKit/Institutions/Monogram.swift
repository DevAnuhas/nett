/// The tile text for a bank or wallet without a logo, exactly as the web's `monogram()`
/// (apps/web/src/lib/institutions/filter.ts): the short code when it has at most 4 letters, else
/// the name's initials (minor words skipped, at most 4), else the short code's first 2 letters.
/// Places that are not institutions (cash, people) have no short code: their name's initials.
public enum Monogram {
  static let minorWords: Set<String> = ["of", "the", "and", "&"]

  public static func text(name: String, shortCode: String?) -> String {
    if let shortCode, !shortCode.isEmpty, shortCode.count <= 4 { return shortCode }
    let initials = name.split(whereSeparator: \.isWhitespace)
      .filter { !minorWords.contains($0.lowercased()) }
      .compactMap(\.first)
      .map { $0.uppercased() }
      .joined()
    if initials.count >= 2 { return String(initials.prefix(4)) }
    if let shortCode, !shortCode.isEmpty { return String(shortCode.prefix(2)) }
    return initials.isEmpty ? "?" : initials
  }
}
