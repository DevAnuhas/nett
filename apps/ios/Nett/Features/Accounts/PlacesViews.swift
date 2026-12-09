import NettKit
import SwiftUI

// Small views shared by the Accounts, Cash count, Spending, People, Plan and Rules screens
// (ui-places). Prefixed `Places` so they never clash with another builder's helpers.

/// Lays children out left to right and wraps them onto new lines (chips at any text size).
struct PlacesFlowLayout: Layout {
  var spacing: CGFloat = 6

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let rows = arrange(subviews, width: proposal.width ?? .infinity)
    let width = rows.map(\.width).max() ?? 0
    let height = rows.reduce(0) { $0 + $1.height } + spacing * CGFloat(max(rows.count - 1, 0))
    return CGSize(width: width, height: height)
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    var y = bounds.minY
    for row in arrange(subviews, width: bounds.width) {
      var x = bounds.minX
      for index in row.indices {
        let size = subviews[index].sizeThatFits(.unspecified)
        subviews[index].place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(width: min(size.width, bounds.width), height: size.height))
        x += size.width + spacing
      }
      y += row.height + spacing
    }
  }

  private struct Row {
    var indices: [Int] = []
    var width: CGFloat = 0
    var height: CGFloat = 0
  }

  private func arrange(_ subviews: Subviews, width: CGFloat) -> [Row] {
    var rows: [Row] = []
    var current = Row()
    for index in subviews.indices {
      let size = subviews[index].sizeThatFits(.unspecified)
      let needed = current.indices.isEmpty ? size.width : current.width + spacing + size.width
      if needed > width, !current.indices.isEmpty {
        rows.append(current)
        current = Row()
      }
      current.width = current.indices.isEmpty ? min(size.width, width) : current.width + spacing + size.width
      current.height = max(current.height, size.height)
      current.indices.append(index)
    }
    if !current.indices.isEmpty { rows.append(current) }
    return rows
  }
}

/// Chips in a wrapping row, drawn by Home's `FreshnessChipView`; nothing when there are none.
struct PlacesChips: View {
  let chips: [FreshnessChip]

  var body: some View {
    if !chips.isEmpty {
      PlacesFlowLayout {
        ForEach(chips, id: \.self) { FreshnessChipView(chip: $0) }
      }
    }
  }
}

/// The failure to show for a write, or nil when its task was cancelled (cancellations are silent).
@MainActor
func placesShown(_ error: APIError) -> APIError? {
  Task.isCancelled ? nil : error
}

/// A row that opens something: full-width tap target, the system's chevron (`RowChevron`), normal
/// text colour (trust rule 7).
struct PlacesRowButton<Label: View>: View {
  let action: () -> Void
  @ViewBuilder let label: () -> Label

  var body: some View {
    Button(action: action) {
      HStack(spacing: 8) {
        label().frame(maxWidth: .infinity, alignment: .leading)
        RowChevron()
      }
      .contentShape(.rect)
    }
    .foregroundStyle(Color.palette.textPrimary)
    .frame(minHeight: 44)
  }
}

/// The bottom bar of a form sheet: the refusal (if any) above the primary button. VoiceOver hears a
/// new refusal as it appears (UX audit, 9 Dec 2026: "Add a name" showed in the footer and was never said).
struct PlacesSheetFooter: View {
  let problem: String?
  let title: String
  var working = false
  var enabled = true
  let action: () -> Void

  var body: some View {
    VStack(spacing: 8) {
      if let problem {
        Text(problem)
          .font(.subheadline)
          .foregroundStyle(Color.palette.danger)
          .frame(maxWidth: .infinity, alignment: .leading)
          .accessibilityLabel("Problem: \(problem)")
      }
      PrimaryButton(title, work: .working(when: working), action: action)
        .disabled(!enabled)
        .accessibilityIdentifier("nett-primary-action")
    }
    .padding(.horizontal, 16)
    .padding(.vertical, 12)
    .background(.bar)
    .onChange(of: problem) { _, refusal in
      if let refusal { AccessibilityNotification.Announcement(refusal).post() }
    }
  }
}

/// What a screen shows when its first read failed: the reason and Try again (`LoadFailedView`).
struct PlacesLoadFailed: View {
  let error: APIError
  let retry: @MainActor () async -> Void

  var body: some View {
    LoadFailedView(title: "Couldn't load this", message: error.userMessage, retry: retry)
  }
}

/// A row that shows an amount and opens a keypad page to change it (keeps forms short; the
/// keypad is `AmountKeypad`, integer maths only).
struct PlacesAmountRow: View {
  let title: String
  @Binding var input: AmountInput
  var hint: String?
  /// Shown when nothing is typed, e.g. "None" or "Rs 0.00".
  var emptyText: String?
  /// Runs as the keypad page opens, before the form is covered. A form with text fields clears
  /// their focus here, so the system keyboard leaves with the form instead of covering the keypad
  /// and coming back over the form on the way back (owner, 9 Dec 2026).
  var onOpen: (() -> Void)?

  var body: some View {
    NavigationLink {
      PlacesAmountPage(title: title, input: $input, hint: hint)
        .onAppear(perform: onOpen)
    } label: {
      LabeledContent(title) {
        if input.isEmpty, let emptyText {
          Text(emptyText).foregroundStyle(Color.palette.textMuted)
        } else {
          MoneyText(money: input.money)
        }
      }
    }
  }
}

/// The keypad on a page of its own, with a hint and Done.
struct PlacesAmountPage: View {
  let title: String
  @Binding var input: AmountInput
  var hint: String?
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    ScrollView {
      VStack(spacing: 16) {
        AmountKeypad(input: $input, title: title)
        if let hint {
          Text(hint)
            .font(.footnote)
            .foregroundStyle(Color.palette.textMuted)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        if !input.isEmpty {
          Button("Clear amount", role: .destructive) { input = AmountInput(currency: input.currency) }
            .actionTone(.destructive)
            .buttonStyle(.borderless)
        }
      }
      .padding(16)
    }
    .background(Color.palette.page)
    .navigationTitle(title)
    .navigationBarTitleDisplayMode(.inline)
    .toolbar {
      // Not `.confirmationAction`: iOS 26 draws that as a prominent glass button with a white
      // glyph on the accent. The amount is already bound, so Done only goes back.
      ToolbarItem(placement: .primaryAction) { Button("Done") { dismiss() } }
    }
  }
}

/// A transaction in a short list (an account's or a person's recent ones); opens its detail. The
/// title gets the row's width and the amount stays whole (`NameAmountRow`), as on the Timeline: a
/// title, a spacer and the amount shared the width three ways, so titles wrapped at a third of it.
struct PlacesTransactionRow: View {
  let item: TransactionListItem
  let today: LocalDate
  let open: () -> Void

  var body: some View {
    PlacesRowButton(action: open) {
      NameAmountRow(spacing: 12) {
        Text(item.merchant ?? item.description).font(.body)
        Text("\(item.counterpartLabel) · \(PlacesFormat.dayHeading(item.purchaseDate, today: today))")
          .font(.subheadline)
          .foregroundStyle(Color.palette.textMuted)
      } amount: {
        MoneyText(money: item.amount, sign: .always, byDirection: true)
        if item.state == .estimated {
          Image(systemName: "clock.badge.questionmark")
            .font(.caption)
            .foregroundStyle(Color.palette.textMuted)
            .accessibilityLabel("Estimated")
        }
      }
    }
    .accessibilityElement(children: .combine)
    .accessibilityHint("Opens the transaction")
  }
}

/// "Show older" under a short list of transactions: loads the next page, with a spinner over the
/// title while it does, so the row never reflows (trust rule 5; UX audit, 9 Dec 2026).
struct PlacesShowOlderButton: View {
  let loading: Bool
  let load: () async throws(APIError) -> Void
  @Binding var error: APIError?

  var body: some View {
    Button {
      Task {
        do throws(APIError) { try await load() } catch { self.error = placesShown(error) }
      }
    } label: {
      WorkingLabel("Show older")
    }
    .buttonWork(.working(when: loading))
    .frame(minHeight: 44)
  }
}

extension UndoCenter {
  /// Offers Undo for a write (trust rule 2, 8 s). A failed undo says so in the same place.
  func placesOffer(_ message: String, undo: @escaping @MainActor () async throws(APIError) -> Void) {
    show(message) { [weak self] in
      do throws(APIError) {
        try await undo()
      } catch {
        guard let shown = placesShown(error) else { return }
        self?.notify("Couldn't undo: \(shown.userMessage)")
      }
    }
  }
}

extension View {
  /// An alert with the API's message for a failed write.
  func placesErrorAlert(_ error: Binding<APIError?>) -> some View {
    alert(
      "That didn't work", isPresented: Binding(get: { error.wrappedValue != nil }, set: { if !$0 { error.wrappedValue = nil } }),
      presenting: error.wrappedValue
    ) { _ in
      Button("OK", role: .cancel) {}
    } message: { error in
      Text(error.userMessage)
    }
  }
}

/// `LocalDate` ⇄ `Date` for `DatePicker` (calendar dates, this phone's time zone).
enum PlacesDates {
  static var calendar: Calendar {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = .current
    return calendar
  }

  static func date(_ local: LocalDate) -> Date {
    calendar.date(from: local.dateComponents) ?? Date()
  }

  static func local(_ date: Date) -> LocalDate {
    LocalDate(containing: date, in: .current)
  }

  static func binding(_ local: Binding<LocalDate>) -> Binding<Date> {
    Binding(get: { date(local.wrappedValue) }, set: { local.wrappedValue = PlacesDates.local($0) })
  }
}

/// Previews: the mock API, a router and an undo center, as the shell provides them.
extension View {
  func placesPreview(api: MockNettAPI = MockNettAPI.preview()) -> some View {
    let center = UndoCenter()
    return self
      .environment(AppServices.preview(api: api))
      .environment(Router())
      .undoSnackbarHost(center)
  }
}
