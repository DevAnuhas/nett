import SwiftUI
import UIKit

/// The chevron at the end of a row that opens something (trust rule 7), drawn as the system draws a
/// navigation link's: forward (it points the other way in right-to-left languages), footnote
/// semibold, in the tertiary label colour. A button row that opens a sheet or a page now looks like
/// the navigation links around it (UX audit, 9 Dec 2026: chevrons were drawn four different ways).
/// `RowSourceScanTests` keeps this the only one drawn by hand.
struct RowChevron: View {
  var body: some View {
    Image(systemName: "chevron.forward")
      .font(.footnote.weight(.semibold))
      .foregroundStyle(Color(uiColor: .tertiaryLabel))
      .accessibilityHidden(true)
  }
}

#Preview("Row chevron") {
  PaletteList {
    NavigationLink("System link") { EmptyView() }
    HStack {
      Text("Button row")
      Spacer()
      RowChevron()
    }
  }
}
