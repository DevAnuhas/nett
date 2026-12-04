import Foundation
import Testing

@testable import NettKit

@Suite("Settings: help and the legal pages")
struct LegalLinksTests {
  @Test("the web's three pages, in its order, under the web's URL with or without a trailing slash")
  func links() throws {
    for base in ["https://nett.example", "https://nett.example/"] {
      let links = LegalLinks.all(webURL: try #require(URL(string: base)))
      #expect(links.map(\.label) == ["Help and support", "Privacy", "Terms"])
      #expect(
        links.map(\.url.absoluteString) == [
          "https://nett.example/support", "https://nett.example/privacy", "https://nett.example/terms",
        ])
    }
  }

  @Test("Delete account links into the privacy page's deletion section")
  func privacyDeletion() throws {
    for base in ["https://nett.example", "https://nett.example/"] {
      let url = LegalLinks.privacyDeletion(webURL: try #require(URL(string: base)))
      #expect(url.absoluteString == "https://nett.example/privacy#deletion")
    }
  }

  @Test("the list is the web's LEGAL_LINKS, path for path and word for word")
  func matchesTheWeb() throws {
    let source = String(decoding: try KitRepo.data("apps/web/src/components/legal/legal-links.tsx"), as: UTF8.self)
    let entry = #/\{\s*href:\s*'/([^']+)',\s*label:\s*'([^']+)'\s*\}/#
    let web = source.matches(of: entry).map { "\($0.1) \($0.2)" }
    #expect(!web.isEmpty, "no LEGAL_LINKS entries found: the web file's shape changed")
    #expect(LegalLinks.pages.map { "\($0.path) \($0.label)" } == web)
  }

  @Test("none of them is a path the app claims, so each opens in Safari")
  func notClaimed() throws {
    let association = try KitRepo.data("apps/web/public/.well-known/apple-app-site-association")
    let text = String(decoding: association, as: UTF8.self)
    #expect(text.contains(#""/auth/app/*""#), "the app's one claimed path moved: check the links still leave the app")
    for page in LegalLinks.pages {
      #expect(!text.contains("\"/\(page.path)"), "\(page.path) is claimed by the app")
    }
  }
}
