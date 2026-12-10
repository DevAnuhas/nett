import NettKit
import SwiftUI

/// Settings → Activity log: everything that touched the ledger, newest first, in plain words
/// (the web's ActivitySection), a page at a time.
struct ActivityLogScreen: View {
  @Environment(ShellContext.self) private var shell
  @State private var model: ActivityModel?

  var body: some View {
    Group {
      if let model {
        content(model)
      } else {
        ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
      }
    }
    .navigationTitle("Activity log")
    .background(Color.palette.page)
    .task {
      if model == nil { model = ActivityModel(api: shell.services.api) }
      await model?.load()
    }
  }

  private func content(_ model: ActivityModel) -> some View {
    let dates = SettingsDates(now: Date())
    return PaletteList {
      if model.hasLoaded, model.entries.isEmpty {
        Text("Nothing yet.").foregroundStyle(Color.palette.textMuted)
      }
      ForEach(model.entries) { entry in
        ActivityRowView(entry: entry, dates: dates)
          .onAppear {
            if entry.id == model.entries.last?.id { Task { await model.loadMore() } }
          }
      }
      if model.isLoading && !model.hasLoaded || model.isLoadingMore {
        ProgressView().frame(maxWidth: .infinity).accessibilityLabel("Loading activity")
      }
      if let error = model.error {
        Section {
          Text(error).foregroundStyle(Color.palette.danger)
          // Shows it is trying, and takes one tap at a time (UX audit, 9 Dec 2026).
          RetryButton {
            if model.hasLoaded { await model.loadMore() } else { await model.load() }
          }
        }
      }
    }
    .scrollContentBackground(.hidden)
    .refreshable { await model.load() }
  }
}

/// What and who on the left; when and the outcome on the right (wraps at large text).
private struct ActivityRowView: View {
  let entry: AuditEntryView
  let dates: SettingsDates

  var body: some View {
    let row = ActivityLabels.row(entry)
    let when = dates.dayAndTime(entry.at)
    ViewThatFits(in: .horizontal) {
      HStack(alignment: .firstTextBaseline, spacing: 12) {
        leading(row)
        Spacer(minLength: 8)
        trailing(row, when: when, alignment: .trailing)
      }
      VStack(alignment: .leading, spacing: 4) {
        leading(row)
        trailing(row, when: when, alignment: .leading)
      }
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(row.what)
    .accessibilityValue("\(row.who). \(when). \(row.outcome)")
  }

  private func leading(_ row: ActivityRow) -> some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(row.what).foregroundStyle(Color.palette.textPrimary)
      Text(row.who).font(.footnote).foregroundStyle(Color.palette.textMuted)
    }
  }

  private func trailing(_ row: ActivityRow, when: String, alignment: HorizontalAlignment) -> some View {
    VStack(alignment: alignment, spacing: 2) {
      Text(when).font(.footnote).monospacedDigit().foregroundStyle(Color.palette.textMuted)
      Text(row.outcome)
        .font(.footnote.weight(row.isProblem ? .semibold : .regular))
        .foregroundStyle(row.isProblem ? Color.palette.warning : Color.palette.textMuted)
    }
  }
}

#Preview("Activity") {
  NavigationStack { ActivityLogScreen() }.shellEnvironment(.preview())
}
#Preview("Activity, dark") {
  NavigationStack { ActivityLogScreen() }.shellEnvironment(.preview()).preferredColorScheme(.dark)
}
#Preview("Activity, large text") {
  NavigationStack { ActivityLogScreen() }.shellEnvironment(.preview()).dynamicTypeSize(.accessibility3)
}
