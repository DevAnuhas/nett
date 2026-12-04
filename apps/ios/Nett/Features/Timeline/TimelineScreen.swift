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
    List {
      if !model.chips.isEmpty {
        Section { TimelineChips(model: model) }
          .listRowBackground(Color.clear)
          .listRowInsets(EdgeInsets(top: 4, leading: 16, bottom: 4, trailing: 16))
      }
      if let error = model.refreshError {
        Section {
          Label(error, systemImage: "exclamationmark.triangle")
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
            .listRowBackground(Color.palette.card)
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
    // In the navigation bar, always: with the system tab bar hidden (UI3), iOS could otherwise
    // dock the field at the bottom, where the app's own tab bar is.
    .searchable(text: $model.searchText, placement: .navigationBarDrawer(displayMode: .automatic), prompt: "Merchant or description")
    .toolbar {
      ToolbarItem(placement: .topBarTrailing) {
        TimelineFilterMenu(model: model) { choosesDates = true }
      }
    }
    .sheet(isPresented: $choosesDates) { TimelineDatesSheet(model: model) }
    .refreshable { await model.refresh() }
    .onChange(of: router.sheet) { old, new in
      // A sheet that may have written (detail, add, import) closed: show what changed.
      if old != nil && new == nil { Task { await model.refresh() } }
    }
  }

  @ViewBuilder private var olderFooter: some View {
    if let error = model.loadMoreError {
      VStack(alignment: .leading, spacing: 8) {
        Text(error).font(.subheadline).foregroundStyle(Color.palette.textMuted)
        Button("Show older") { Task { await model.loadMore() } }
          .buttonStyle(.bordered)
      }
      .listRowBackground(Color.palette.card)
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
      ContentUnavailableView {
        Label("Couldn't load the timeline", systemImage: "exclamationmark.triangle")
      } description: {
        Text(message)
      } actions: {
        Button("Try again") { Task { await model.load() } }
          .buttonStyle(.bordered)
      }
    case .loaded where model.isEmpty:
      if model.isFiltered {
        ContentUnavailableView {
          Label("No transactions match", systemImage: "magnifyingglass")
        } description: {
          Text("Try fewer filters, or a shorter search.")
        } actions: {
          Button("Clear filters") { model.clearFilters() }
            .buttonStyle(.bordered)
        }
      } else {
        ContentUnavailableView {
          Label("Nothing here yet", systemImage: "list.bullet.rectangle")
        } description: {
          Text("Bank SMS alerts and imported statements appear here, newest first.")
        } actions: {
          Button("Import a statement") { router.open(.importFile) }
            .buttonStyle(.bordered)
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
      HStack(spacing: 8) {
        ForEach(model.chips) { chip in
          Button {
            model.clear(chip.field)
          } label: {
            HStack(spacing: 4) {
              Text(chip.label).lineLimit(1)
              Image(systemName: "xmark.circle.fill").accessibilityHidden(true)
            }
            .font(.subheadline.weight(.medium))
            .frame(minHeight: 44)
          }
          .buttonStyle(.bordered)
          .buttonBorderShape(.capsule)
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
      Form {
        Section {
          LocalDayPicker(title: "From", day: Binding(get: { draft.from }, set: { draft.setFrom($0) }), latest: draft.today)
          LocalDayPicker(title: "To", day: Binding(get: { draft.to }, set: { draft.setTo($0) }), latest: draft.today)
        }
        .listRowBackground(Color.palette.card)
        if hasDates {
          Section {
            Button("Any date", systemImage: "calendar.badge.minus") {
              model.setDates(from: nil, to: nil)
              dismiss()
            }
            .tint(Color.palette.accent)
          }
          .listRowBackground(Color.palette.card)
        }
      }
      .scrollContentBackground(.hidden)
      .background(Color.palette.page)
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
    .presentationDetents([.medium, .large])
  }
}

/// One timeline row: state mark, title, subtitle, open-question marker, signed amount, chevron.
/// Wraps to a stacked layout at accessibility text sizes so nothing truncates the amount.
struct TimelineRowView: View {
  let row: TimelineModel.Row
  @Environment(\.dynamicTypeSize) private var typeSize

  private var item: TransactionListItem { row.item }

  var body: some View {
    let layout =
      typeSize.isAccessibilitySize
      ? AnyLayout(VStackLayout(alignment: .leading, spacing: 6))
      : AnyLayout(HStackLayout(alignment: .top, spacing: 12))
    HStack(alignment: .center, spacing: 8) {
      layout {
        HStack(alignment: .top, spacing: 10) {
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
                .font(.caption.weight(.medium))
                .foregroundStyle(Color.palette.warning)
            }
          }
        }
        if !typeSize.isAccessibilitySize { Spacer(minLength: 8) }
        VStack(alignment: typeSize.isAccessibilitySize ? .leading : .trailing, spacing: 2) {
          MoneyText(money: item.amount, sign: .always, byDirection: true)
            .strikethrough(item.state == .void)
          if let original = item.original, original.currency != item.amount.currency {
            MoneyText(money: original).font(.caption)
          }
        }
      }
      Image(systemName: "chevron.forward")
        .font(.footnote.weight(.semibold))
        .foregroundStyle(Color.palette.textMuted)
        .accessibilityHidden(true)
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
