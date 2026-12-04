import Foundation

/// The owner's decision (4 Dec 2026): the product is written "Nett", with a capital N, wherever
/// people read it: app copy, widgets, the share extension, Face ID and other permission prompts,
/// notifications, Shortcuts and App Intents. Lower-case `nett` stays only where it names something
/// for a machine (the URL scheme, bundle and group ids, Keychain groups, domains, packages, paths).
/// `ProductNameScanTests` runs the rule over every string literal the app is built from, the
/// Info.plists and the xcconfig display strings.
enum ProductNameRules {
  /// A place where lower-case `nett` is used as the product name.
  struct Slip: CustomStringConvertible, Equatable {
    let place: String
    let text: String

    var description: String { "\(place): \(text)" }
  }

  /// A shape in which lower-case `nett` names something for a machine, not the product.
  struct Identifier {
    let name: String
    let pattern: String
  }

  /// The allow-list. Nothing else needs an entry: snake case (`nett_dev_…`, `nett_session`) because
  /// `_` is a word character, so `nett` in it is not a word, and `NETT_` variables because the rule
  /// is case-sensitive. A bare `nett` with nothing around it reads as the product's name, so it is
  /// a slip unless its line is in `allowedPlaces`.
  static let identifiers: [Identifier] = [
    Identifier(
      name: "a URL scheme: nett://open, nett-dev://auth, nett:auth/callback, nett%3A%2F%2F",
      pattern: #"\bnett(?:-[a-z]+)?(?::(?=[/A-Za-z0-9])|%3A)"#),
    Identifier(name: "a package: @nett/core", pattern: #"@nett/"#),
    Identifier(
      name: "a dotted name: com.arnoandco.nett, group.com.arnoandco.nett.shared, nett.app",
      pattern: #"[A-Za-z0-9_-]\.nett\b|\bnett\.[A-Za-z0-9_-]"#),
    Identifier(
      name: "a kebab-case name: nett-ledger.vercel.app, nett-mark.svg, nett-dev",
      pattern: #"[A-Za-z0-9]-nett\b|\bnett-[A-Za-z0-9]"#),
    Identifier(name: "a path: brand/nett-mark.svg, /nett", pattern: #"/nett\b|\bnett/"#),
  ]

  /// A line where a bare `nett` is an identifier after all: the file, a snippet of the line, and why.
  struct Allowed: Equatable {
    let path: String
    let snippet: String
    let reason: String
  }

  static let allowedPlaces = [
    Allowed(
      path: "NettKit/Sources/NettKit/App/NettConfig.swift", snippet: #"urlScheme: "nett""#,
      reason: "the preview configuration's URL scheme (NETT_URL_SCHEME)"),
    Allowed(
      path: "NettKit/Sources/NettKit/Features/SignIn/DeepLink.swift", snippet: #"scheme: String = "nett""#,
      reason: "the default URL scheme"),
    Allowed(path: "NettShare/ShareImportView.swift", snippet: #"urlScheme: "nett")"#, reason: "the previews' URL scheme"),
    Allowed(path: "Shared/CountCashIntent.swift", snippet: #"?? "nett""#, reason: "the URL scheme when Info.plist has none"),
    Allowed(
      path: "NettKit/Sources/NettKit/Features/Settings/Agents.swift", snippet: #"--transport http nett \("#,
      reason: "the MCP server's name in Claude Code's config, as the web's command writes it"),
  ]

  /// Lower-case `nett` as a word: not `Nett`, `NETT`, `nettle` or `Bennett`.
  static let word = #"\bnett\b"#

  /// Each lower-case `nett` in `text` that no identifier shape covers.
  static func slips(in text: String) -> [Range<String.Index>] {
    let allowed = identifiers.flatMap { ranges(of: $0.pattern, in: text) }
    return ranges(of: word, in: text).filter { word in
      !allowed.contains { $0.lowerBound <= word.lowerBound && word.upperBound <= $0.upperBound }
    }
  }

  /// The slips in a Swift file's string literals, one per line they are on, except on allowed lines.
  static func slips(in source: SwiftSource, allowedPlaces: [Allowed] = allowedPlaces) -> [Slip] {
    let allowed = allowedPlaces.filter { $0.path == source.path }
    var found: [Slip] = []
    for range in source.literals {
      let text = source.literal(range)
      for slip in slips(in: text) {
        let line = source.line(at: range.lowerBound + text.utf8.distance(from: text.startIndex, to: slip.lowerBound))
        let place = "\(source.path):\(line)"
        let isAllowed = allowed.contains { source.originalLine(line).contains($0.snippet) }
        if !isAllowed && found.last?.place != place { found.append(Slip(place: place, text: text)) }
      }
    }
    return found
  }

  private static func ranges(of pattern: String, in text: String) -> [Range<String.Index>] {
    guard let regex = try? NSRegularExpression(pattern: pattern) else { return [] }
    return regex.matches(in: text, range: NSRange(text.startIndex..., in: text)).compactMap { Range($0.range, in: text) }
  }
}
