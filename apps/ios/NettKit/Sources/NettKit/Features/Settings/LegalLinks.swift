import Foundation

/// One of the web's help and legal pages, opened in Safari.
public struct LegalLink: Identifiable, Hashable, Sendable {
  public let label: String
  public let url: URL

  public var id: String { label }
}

/// Help and the legal pages, as core lists them for every app (`LEGAL_LINKS`,
/// packages/core/src/legal-links.ts, D-055). The web shows them on sign-in, in
/// Settings and on the "deleted" page; so does the app (Settings › About). They open in Safari: the
/// app claims only `/auth/app/*` of the web's domain (apple-app-site-association).
public enum LegalLinks {
  /// The privacy page's path, which Delete account also links into.
  static let privacyPath = "privacy"

  /// Core's paths and labels, in its order (`LegalLinksTests` holds them to core's list through
  /// the fixture apps/ios/scripts/export-legal-links.ts writes, which CI checks against core).
  static let pages: [(path: String, label: String)] = [
    ("support", "Help and support"),
    (privacyPath, "Privacy"),
    ("terms", "Terms"),
  ]

  /// Every link, on the web at `webURL`.
  public static func all(webURL: URL) -> [LegalLink] {
    pages.map { LegalLink(label: $0.label, url: webURL.appending(path: $0.path)) }
  }

  /// The privacy page's deletion section (`/privacy#deletion`): what deleting an account means, and
  /// what is left and for how long.
  public static func privacyDeletion(webURL: URL) -> URL {
    let page = webURL.appending(path: privacyPath)
    var components = URLComponents(url: page, resolvingAgainstBaseURL: false)
    components?.fragment = "deletion"
    return components?.url ?? page
  }
}
