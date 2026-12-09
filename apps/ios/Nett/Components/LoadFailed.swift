import NettKit
import SwiftUI

/// "Try again" after a read failed: secondary, with a spinner in its icon's place while the read
/// runs and disabled meanwhile, so repeated taps don't start repeated reads and the button never
/// changes size (trust rule 5; UX audit, 9 Dec 2026). The working state is the button's own and lasts
/// exactly as long as `retry`.
struct RetryButton: View {
  let retry: @MainActor () async -> Void
  @State private var working = false

  static let title = "Try again"

  var body: some View {
    Button {
      working = true
      Task {
        await retry()
        working = false
      }
    } label: {
      WorkingLabel(Self.title, systemImage: "arrow.clockwise")
    }
    .buttonStyle(.nettSecondary)
    .buttonWork(.working(when: working))
  }
}

/// What a screen, a sheet or a picker shows when its read failed: what couldn't load, the reason,
/// and Try again. Never an endless spinner, never a dead end (UX audit, 9 Dec 2026).
struct LoadFailedView: View {
  let title: String
  var systemImage = "exclamationmark.triangle"
  let message: String
  let retry: @MainActor () async -> Void

  var body: some View {
    ContentUnavailableView {
      Label(title, systemImage: systemImage)
    } description: {
      Text(message)
    } actions: {
      RetryButton(retry: retry)
    }
  }
}

#Preview("Load failed") {
  LoadFailedView(title: "Couldn't load your accounts", message: "You're offline. Check your connection.") {
    try? await Task.sleep(for: .seconds(2))
  }
  .background(Color.palette.page)
}
