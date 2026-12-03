import NettKit
import WidgetKit

extension WidgetSnapshotWriter {
  /// The app's writer: the App Group container from `AppServices`, and a WidgetKit reload after
  /// every write or delete. Home writes after each successful read; nothing else writes.
  @MainActor static func app(_ services: AppServices) -> WidgetSnapshotWriter {
    WidgetSnapshotWriter(directory: services.appGroupURL) {
      Task { @MainActor in WidgetCenter.shared.reloadAllTimelines() }
    }
  }

  /// Sign-out (the shell calls this, docs/ios/ARCHITECTURE.md §3.3): deletes the snapshot so the
  /// Home Screen and Lock Screen widgets stop showing the last figure, and reloads them.
  @MainActor static func deleteForSignOut(_ services: AppServices) {
    // Deleting a missing file is not an error. A file that cannot be deleted at this moment stays
    // until the next sign-in's first Home read overwrites it (and the widget marks it stale).
    try? app(services).delete()
  }
}
