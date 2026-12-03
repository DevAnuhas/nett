// A static placeholder widget so the extension has something to build. Widgets never call the
// network (I-008); the real ones read the App Group snapshot.
import NettKit
import SwiftUI
import WidgetKit

struct PlaceholderEntry: TimelineEntry {
  let date: Date
}

struct PlaceholderProvider: TimelineProvider {
  func placeholder(in context: Context) -> PlaceholderEntry {
    PlaceholderEntry(date: .now)
  }

  func getSnapshot(in context: Context, completion: @escaping (PlaceholderEntry) -> Void) {
    completion(PlaceholderEntry(date: .now))
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<PlaceholderEntry>) -> Void) {
    completion(Timeline(entries: [PlaceholderEntry(date: .now)], policy: .never))
  }
}

struct PlaceholderWidgetView: View {
  let entry: PlaceholderEntry

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      Image(systemName: "equal.circle.fill")
        .foregroundStyle(.tint)
      Text("nett")
        .font(.headline)
      Text("v\(NettKit.storageVersion)")
        .font(.caption)
        .foregroundStyle(Color.palette.textSecondary)
    }
    .containerBackground(Color.palette.background, for: .widget)
  }
}

struct PlaceholderWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "PlaceholderWidget", provider: PlaceholderProvider()) { entry in
      PlaceholderWidgetView(entry: entry)
    }
    .configurationDisplayName("nett")
    .description("Placeholder while the widgets are built.")
    .supportedFamilies([.systemSmall])
  }
}
