import NettKit
import SwiftUI

/// The Timeline tab (docs/ios/ARCHITECTURE.md §10.2; the web's /timeline): every transaction,
/// newest first, in sections by purchase day, with search, filters and infinite scroll. Tapping a
/// row opens its detail sheet. The shell puts this in the tab's `NavigationStack`.
struct TimelineScreen: View {
  /// Set when opened for one account, person or category (`AppRoute.timelineFiltered`).
  var scope: TimelineScope?
  @Environment(AppServices.self) private var services
  @State private var model: TimelineModel?

  var body: some View {
    Group {
      if let model {
        TimelineList(model: model)
      } else {
        ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
      }
    }
    .background(Color.palette.page)
    .navigationTitle("Timeline")
    .task {
      if model == nil { model = TimelineModel(api: services.api, scope: scope) }
      await model?.load()
    }
  }
}

private struct TimelineList: View {
  @Bindable var model: TimelineModel
  @Environment(Router.self) private var router
  @State private var choosesDates = false

  var body: some View {
    PaletteList {
      if !model.chips.isEmpty {
        // A filter or search change shows it is loading here, over the rows of the last one.
        Section {
          HStack(spacing: ControlSpacing.medium) {
            TimelineChips(model: model)
            if model.isReloading { reloadMark }
          }
        }
        .listRowBackground(Color.clear)
        .listRowInsets(EdgeInsets(top: 4, leading: 16, bottom: 4, trailing: 16))
      }
      if model.refreshError != nil {
        // The reason is the failure's; the way forward is the same whatever it was.
        Section {
          Label(RefreshText.failed, systemImage: "wifi.exclamationmark")
            .font(.subheadline)
            .foregroundStyle(Color.palette.textMuted)
        }
      }
      ForEach(model.sections) { section in
        Section(section.heading) {
          ForEach(section.rows) { row in
            Button {
              router.open(.transaction(id: row.id))
            } label: {
              TimelineRowView(row: row)
            }
            .tint(Color.palette.textPrimary)
          }
        }
      }
      if model.phase == .loaded && (model.hasMore || model.loadMoreError != nil) {
        Section { olderFooter }
      }
    }
    .listStyle(.insetGrouped)
    .scrollContentBackground(.hidden)
    .overlay { overlay }
    .overlay(alignment: .top) {
      // A search with no chips row to show its reload in: over the top of the rows, never as a row
      // of its own, which pushed every row down and back as it came and went (review of #117,
      // 10 Dec 2026).
      if model.isReloading && model.chips.isEmpty {
        reloadMark
          .padding(ControlSpacing.medium)
          .background(Color.palette.raised, in: Capsule())
          .padding(.top, ControlSpacing.medium)
          .allowsHitTesting(false)
      }
    }
    // In the navigation bar, always: with the system tab bar hidden (UI3), iOS could otherwise
    // dock the field at the bottom, where the app's own tab bar is.
    .searchable(text: $model.searchText, placement: .navigationBarDrawer(displayMode: .automatic), prompt: "Merchant or description")
    .toolbar {
      ToolbarItem(placement: .topBarTrailing) {
        TimelineFilterMenu(model: model) { choosesDates = true }
      }
    }
    .nettSheet(isPresented: $choosesDates) { TimelineDatesSheet(model: model) }
    .refreshable { await model.refresh() }
    .onChange(of: router.sheet) { old, new in
      // A sheet that may have written (detail, add, import) closed: show what changed.
      if old != nil && new == nil { Task { await model.refresh() } }
    }
  }

  /// That a filter or search change is reading its rows.
  private var reloadMark: some View {
    ProgressView().accessibilityLabel("Loading transactions")
  }

  @ViewBuilder private var olderFooter: some View {
    if let error = model.loadMoreError {
      VStack(alignment: .leading, spacing: 8) {
        Text(error).font(.subheadline).foregroundStyle(Color.palette.textMuted)
        Button("Show older") { Task { await model.loadMore() } }
          .buttonStyle(.nettSecondary)
      }
    } else {
      ProgressView()
        .frame(maxWidth: .infinity)
        .accessibilityLabel("Loading older transactions")
        .listRowBackground(Color.clear)
        .task(id: model.nextCursor) { await model.loadMore() }
    }
  }

  @ViewBuilder private var overlay: some View {
    switch model.phase {
    case .idle, .loading:
      ProgressView("Loading transactions")
    case .failed(let message):
      LoadFailedView(title: "Couldn't load the timeline", message: message) { await model.load() }
    case .loaded where model.isEmpty:
      if let place = model.emptyPlace {
        // Opened for one place and nothing else narrows it: that place has nothing yet.
        ContentUnavailableView {
          Label(TimelineText.emptyTitle(place), systemImage: "list.bullet.rectangle")
        } description: {
          Text(TimelineText.emptyDescription(place))
        } actions: {
          if place.kind == .account {
            Button("Import a statement") { router.open(.importFileFor(accountId: place.id)) }
              .buttonStyle(.nettSecondary)
          }
        }
      } else if model.isFiltered {
        ContentUnavailableView {
          Label("No transactions match", systemImage: "magnifyingglass")
        } description: {
          Text("Try fewer filters, or a shorter search.")
        } actions: {
          Button("Clear filters") { model.clearFilters() }
            .buttonStyle(.nettSecondary)
        }
      } else {
        ContentUnavailableView {
          Label("Nothing here yet", systemImage: "list.bullet.rectangle")
        } description: {
          Text("Bank SMS alerts and imported statements appear here, newest first.")
        } actions: {
          Button("Import a statement") { router.open(.importFile) }
            .buttonStyle(.nettSecondary)
        }
      }
    case .loaded:
      EmptyView()
    }
  }
}

/// The active filters as chips ("Account: ComBank savings ×"), each one tap to clear: what the rows
/// are narrowed to is always in view (a Timeline opened from a place starts with one).
private struct TimelineChips: View {
  let model: TimelineModel

  var body: some View {
    ScrollView(.horizontal, showsIndicators: false) {
      HStack(spacing: ControlSpacing.medium) {
        ForEach(model.chips) { chip in
          Button {
            model.clear(chip.field)
          } label: {
            HStack(alignment: .firstTextBaseline, spacing: ControlSpacing.small) {
              Text(chip.label)
              Image(systemName: "xmark.circle.fill").accessibilityHidden(true)
            }
          }
          .buttonStyle(.nettSecondary)
          .tint(Color.palette.accent)
          .accessibilityLabel(chip.accessibilityLabel)
          .accessibilityHint("Clears this filter")
        }
      }
    }
  }
}

/// Account, category, state and kind, each a submenu showing its current value, and Dates…
/// (the web's From / To), which opens a sheet.
private struct TimelineFilterMenu: View {
  @Bindable var model: TimelineModel
  let chooseDates: () -> Void

  var body: some View {
    Menu {
      Picker("Account", selection: $model.filters.accountId) {
        Text("All accounts").tag(String?.none)
        ForEach(model.accountOptions) { Text($0.name).tag(Optional($0.id)) }
      }
      .pickerStyle(.menu)
      Picker("Category", selection: $model.filters.categoryId) {
        Text("All categories").tag(String?.none)
        ForEach(model.categoryOptions) { Text($0.name).tag(Optional($0.id)) }
      }
      .pickerStyle(.menu)
      Picker("State", selection: $model.filters.state) {
        Text("Any state").tag(TxnState?.none)
        ForEach(TxnState.known, id: \.self) { Text(TransactionText.stateName($0)).tag(Optional($0)) }
      }
      .pickerStyle(.menu)
      Picker("Kind", selection: $model.filters.kind) {
        Text("Any kind").tag(TxnKind?.none)
        ForEach(TxnKind.known, id: \.self) { Text(TransactionText.kindName($0)).tag(Optional($0)) }
      }
      .pickerStyle(.menu)
      Button(action: chooseDates) {
        Label("Dates…", systemImage: "calendar")
        Text(TimelineDates.label(from: model.filters.from, to: model.filters.to, today: model.today) ?? "Any date")
      }
      if model.filters.isActive {
        Divider()
        Button("Clear filters", systemImage: "xmark.circle") { model.filters = .init() }
      }
    } label: {
      Label(
        "Filters",
        systemImage: model.filters.isActive
          ? "line.3.horizontal.decrease.circle.fill" : "line.3.horizontal.decrease.circle")
    }
    .accessibilityValue(model.filters.isActive ? "On" : "Off")
  }
}

/// Dates…: From and To, as the web's date range. Days are the owner's calendar days, never after
/// today; moving one end past the other moves the other with it (`TimelineDatesDraft`). The one
/// primary button names what it shows ("Show 1–30 Nov"); "Any date" (the web's words) clears it.
private struct TimelineDatesSheet: View {
  let model: TimelineModel
  @Environment(\.dismiss) private var dismiss
  @State private var draft: TimelineDatesDraft

  init(model: TimelineModel) {
    self.model = model
    _draft = State(initialValue: TimelineDatesDraft(from: model.filters.from, to: model.filters.to, today: model.today))
  }

  private var hasDates: Bool { model.filters.from != nil || model.filters.to != nil }

  var body: some View {
    NavigationStack {
      PaletteForm {
        Section {
          LocalDayPicker(title: "From", day: Binding(get: { draft.from }, set: { draft.setFrom($0) }), latest: draft.today)
          LocalDayPicker(title: "To", day: Binding(get: { draft.to }, set: { draft.setTo($0) }), latest: draft.today)
        }
        if hasDates {
          Section {
            Button("Any date", systemImage: "calendar.badge.minus") {
              model.setDates(from: nil, to: nil)
              dismiss()
            }
            .tint(Color.palette.accent)
          }
        }
      }
      .navigationTitle("Dates")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
      }
      .safeAreaInset(edge: .bottom) {
        PrimaryButton(draft.buttonTitle, systemImage: "calendar") {
          model.setDates(from: draft.from, to: draft.to)
          dismiss()
        }
        .controlSize(.large)
        .padding()
        .background(.bar)
      }
    }
  }
}

/// One timeline row: state mark, title, subtitle, open-question marker, signed amount, chevron.
/// The amount stays whole on one line (`NameAmountRow`): it moves under the title when they can't
/// share a line, and always at accessibility text sizes.
struct TimelineRowView: View {
  let row: TimelineModel.Row
  @Environment(\.dynamicTypeSize) private var typeSize

  private var item: TransactionListItem { row.item }

  /// The state mark beside the title, or above it at accessibility sizes: beside it, its column
  /// left the title so little room that words broke mid-word ("Vegeta-bles", 9 Dec 2026). Home's
  /// account rows put their logo on its own line the same way.
  private var markAndTitle: AnyLayout {
    typeSize.isAccessibilitySize
      ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
      : AnyLayout(HStackLayout(alignment: .top, spacing: 10))
  }

  var body: some View {
    HStack(alignment: .center, spacing: 8) {
      NameAmountRow(spacing: 12) {
        markAndTitle {
          TimelineStateMark(state: item.state)
          VStack(alignment: .leading, spacing: 2) {
            Text(row.title)
              .font(.body)
              .foregroundStyle(Color.palette.textPrimary)
            if let subtitle = row.subtitle {
              Text(subtitle)
                .font(.subheadline)
                .foregroundStyle(Color.palette.textMuted)
            }
            if item.hasOpenQuestion {
              Label("Question open", systemImage: "questionmark.bubble")
                .labelStyle(.inlineIcon)
                .font(.caption.weight(.medium))
                .foregroundStyle(Color.palette.warning)
            }
          }
        }
      } amount: {
        MoneyText(money: item.amount, sign: .always, byDirection: true)
          .strikethrough(item.state == .void)
        if let original = item.original, original.currency != item.amount.currency {
          MoneyText(money: original).font(.caption)
        }
      }
      RowChevron()
    }
    .padding(.vertical, 2)
    .contentShape(.rect)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(row.title)
    .accessibilityValue(accessibilityValue)
    .accessibilityHint("Opens the details")
  }

  private var accessibilityValue: String {
    var parts = [MoneyFormatter.spokenDescription(item.amount, sign: .always)]
    if let subtitle = row.subtitle { parts.append(subtitle) }
    parts.append(TransactionText.stateName(item.state))
    if item.hasOpenQuestion { parts.append("Question open") }
    return parts.joined(separator: ", ")
  }
}

/// The state glyph: confirmed `=` in mint, estimated a clock, needs a look in orange, void crossed.
/// Hidden from VoiceOver: rows and headers say the state in words.
struct TimelineStateMark: View {
  let state: TxnState
  @ScaledMetric(relativeTo: .body) private var size: CGFloat = 20

  var body: some View {
    Image(systemName: TransactionText.stateSymbol(state))
      .font(.system(size: size * 0.8))
      .foregroundStyle(colour)
      .frame(width: size, height: size)
      .accessibilityHidden(true)
  }

  private var colour: Color {
    switch state {
    case .confirmed: Color.palette.accent
    case .needsReview: Color.palette.warning
    case .estimated, .void, .unknown: Color.palette.textMuted
    }
  }
}

#Preview("Timeline") {
  NavigationStack { TimelineScreen() }
    .environment(AppServices.preview())
    .environment(Router())
    .environment(UndoCenter())
}

#Preview("Timeline, dark") {
  NavigationStack { TimelineScreen() }
    .environment(AppServices.preview())
    .environment(Router())
    .environment(UndoCenter())
    .preferredColorScheme(.dark)
}

#Preview("Dates") {
  TimelineDatesSheet(model: TimelineModel(api: MockNettAPI.preview()))
}

#Preview("Timeline, largest text") {
  NavigationStack { TimelineScreen() }
    .environment(AppServices.preview())
    .environment(Router())
    .environment(UndoCenter())
    .dynamicTypeSize(.accessibility5)
}
