import NettKit
import SwiftUI

/// Help and the legal pages as a row of links under a signed-out screen (the web's LegalLinks on
/// sign-in and the "deleted" page). Each opens in Safari; the row wraps under large text. Each link
/// is at least 44 pt tall.
struct LegalLinksRow: View {
  @Environment(ShellContext.self) private var shell

  var body: some View {
    let links = LegalLinks.all(webURL: shell.services.config.webURL)
    ViewThatFits(in: .horizontal) {
      HStack(spacing: 20) { items(links) }
      // The links are 44 pt tall already: no gap between them stacked.
      VStack(alignment: .leading, spacing: 0) { items(links) }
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
        // A 44 pt tall target, the whole label wide (UX audit, 9 Dec 2026).
        .frame(minHeight: ControlSpacing.minimumTarget)
        .contentShape(.rect)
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
