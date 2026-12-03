// Safe to spend (docs/ios/ARCHITECTURE.md §6, I-008): reads the snapshot the app writes after every
// Home read from the App Group; never calls the network, never touches the session. The amount is
// `privacySensitive` (hidden on a locked phone: proposed, owner question D1).
import NettKit
import SwiftUI
import WidgetKit

struct SafeToSpendEntry: TimelineEntry {
  let state: WidgetEntryState
  var date: Date { state.date }
}

struct SafeToSpendProvider: TimelineProvider {
  func placeholder(in context: Context) -> SafeToSpendEntry {
    SafeToSpendEntry(state: WidgetTimeline.state(.sample(at: .now), at: .now, calendar: .current))
  }

  func getSnapshot(in context: Context, completion: @escaping (SafeToSpendEntry) -> Void) {
    // The gallery shows a synthetic figure; a placed widget shows the real one.
    let snapshot = context.isPreview ? WidgetSnapshot.sample(at: .now) : Self.read()
    completion(SafeToSpendEntry(state: WidgetTimeline.state(snapshot, at: .now, calendar: .current)))
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<SafeToSpendEntry>) -> Void) {
    let entries = WidgetTimeline.entries(Self.read(), now: .now, calendar: .current).map(SafeToSpendEntry.init)
    // Signed out: nothing changes until the app writes a snapshot (and reloads the widgets).
    let policy: TimelineReloadPolicy = entries.count > 1 ? .atEnd : .never
    completion(Timeline(entries: entries, policy: policy))
  }

  static func read() -> WidgetSnapshot? {
    WidgetSnapshotWriter(directory: SharedContainer.url, reload: {}).read()
  }
}

struct SafeToSpendWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "SafeToSpend", provider: SafeToSpendProvider()) { entry in
      SafeToSpendView(state: entry.state)
        .containerBackground(Color.palette.page, for: .widget)
    }
    .configurationDisplayName("Safe to spend")
    .description("What you can spend today without touching savings or bills.")
    .supportedFamilies([.systemSmall, .systemMedium, .accessoryRectangular, .accessoryInline, .accessoryCircular])
  }
}

extension WidgetSnapshot {
  /// The gallery's and placeholders' figure (synthetic).
  static func sample(at date: Date) -> WidgetSnapshot {
    WidgetSnapshot(
      updatedAt: date, safeToday: Money(minor: 665_877, currency: "LKR"), overBy: nil, daysLeft: 22,
      provisional: false, openQuestions: 3, cashLastCountedOn: nil)
  }
}
