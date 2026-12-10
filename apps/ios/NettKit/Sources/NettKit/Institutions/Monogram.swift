/// The tile text for a bank or wallet without a logo: at most `maxLength` letters, so it always fits
/// the tile on one line (owner, 9 Dec 2026: "DFCC" wrapped to "DFC" over "C"). The short code when
/// it has at most 3 letters, else the name's initials (minor words skipped, at most 3), else the
/// short code's first 2 letters. Places that are not institutions (cash, people) have no short
/// code: their name's initials.
///
/// The web's `monogram()` (apps/web/src/lib/institutions/filter.ts) still allows 4 letters; it must
/// change to this rule so both draw the same tile (proposed, docs/ios/DECISIONS-FOR-OWNER.md).
public enum Monogram {
  /// The most letters a tile shows.
  public static let maxLength = 3
  static let minorWords: Set<String> = ["of", "the", "and", "&"]

  public static func text(name: String, shortCode: String?) -> String {
    if let shortCode, !shortCode.isEmpty, shortCode.count <= maxLength { return shortCode }
    let initials = name.split(whereSeparator: \.isWhitespace)
      .filter { !minorWords.contains($0.lowercased()) }
      .compactMap(\.first)
      .map { $0.uppercased() }
      .joined()
    if initials.count >= 2 { return String(initials.prefix(maxLength)) }
    if let shortCode, !shortCode.isEmpty { return String(shortCode.prefix(2)) }
    return initials.isEmpty ? "?" : initials
  }
}
