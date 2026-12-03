// Placeholder root view (foundation builder). Proves the app links NettKit and reads the palette;
// replaced by RootView when the UI lands.
import NettKit
import SwiftUI

struct PlaceholderRootView: View {
  var body: some View {
    ContentUnavailableView {
      Label("nett", systemImage: "equal.circle.fill")
    } description: {
      Text("The iPhone app is being built. Storage format v\(NettKit.storageVersion).")
        .foregroundStyle(Color.palette.textSecondary)
    }
  }
}

#Preview {
  PlaceholderRootView()
}
