import NettKit
import SwiftUI

/// Help and the legal pages as a row of links under a signed-out screen (the web's LegalLinks on
/// sign-in and the "deleted" page). Each opens in Safari; the row wraps under large text.
struct LegalLinksRow: View {
  @Environment(ShellContext.self) private var shell

  var body: some View {
    let links = LegalLinks.all(webURL: shell.services.config.webURL)
    ViewThatFits(in: .horizontal) {
      HStack(spacing: 20) { items(links) }
      VStack(alignment: .leading, spacing: 12) { items(links) }
    }
    .font(.subheadline)
    .accessibilityElement(children: .contain)
    .accessibilityLabel("Help and legal")
  }

  private func items(_ links: [LegalLink]) -> some View {
    ForEach(links) { link in
      Link(destination: link.url) {
        HStack(spacing: 4) {
          Text(link.label)
          Image(systemName: "arrow.up.right").imageScale(.small).accessibilityHidden(true)
        }
      }
      .accessibilityHint("Opens in Safari")
    }
  }
}

#Preview("Legal links") {
  LegalLinksRow().padding().shellEnvironment(.preview())
}
#Preview("Legal links, large text") {
  LegalLinksRow().padding().shellEnvironment(.preview()).dynamicTypeSize(.accessibility3)
}
