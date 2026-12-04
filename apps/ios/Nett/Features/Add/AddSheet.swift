import NettKit
import SwiftUI

/// The Add sheet, opened by the + beside the tab bar (docs/ios/ARCHITECTURE.md §10.1): Spend,
/// Money in, Count cash, Receipt photo, Import statement. The forms push inside the sheet; Count
/// cash and Import statement are sheets of their own (the router swaps this one for them).
struct AddSheet: View {
  @Environment(Router.self) private var router
  @Environment(\.dismiss) private var dismiss
  /// The choices, then any form pushed on them (a `NavigationPath`, so a form may push values of
  /// its own types too).
  @State private var path: NavigationPath

  enum Choice: Hashable {
    case spend
    case moneyIn
    case receipt
  }

  /// `start` opens a form straight away, over the choices (Back shows them): the Home Screen's
  /// "Add a spend" opens on `.spend`.
  init(start: Choice? = nil) {
    var path = NavigationPath()
    if let start { path.append(start) }
    _path = State(initialValue: path)
  }

  var body: some View {
    NavigationStack(path: $path) {
      List {
        Section {
          NavigationLink(value: Choice.spend) {
            AddChoiceRow(title: "Spend", detail: "Money you paid, in cash or by card", systemImage: "arrow.up.right.circle")
          }
          NavigationLink(value: Choice.moneyIn) {
            AddChoiceRow(title: "Money in", detail: "Money you received", systemImage: "arrow.down.left.circle")
          }
          Button {
            router.open(.cashCount(accountId: nil))
          } label: {
            AddChoiceRow(title: "Count cash", detail: "What's in your wallet right now", systemImage: "banknote", opensSheet: true)
          }
          NavigationLink(value: Choice.receipt) {
            AddChoiceRow(title: "Receipt photo", detail: "Keep the bill with the payment", systemImage: "doc.text.viewfinder")
          }
          Button {
            router.open(.importFile)
          } label: {
            AddChoiceRow(
              title: "Import statement", detail: "Check a bank statement to the cent", systemImage: "square.and.arrow.down",
              opensSheet: true)
          }
        }
        .listRowBackground(Color.palette.card)
      }
      .listStyle(.insetGrouped)
      .scrollContentBackground(.hidden)
      .background(Color.palette.page)
      .navigationTitle("Add")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } }
      }
      .navigationDestination(for: Choice.self) { choice in
        switch choice {
        case .spend: AddEntryForm(direction: .out)
        case .moneyIn: AddEntryForm(direction: .in)
        case .receipt: ReceiptForm()
        }
      }
    }
    .environment(\.closeMoneySheet, CloseMoneySheet { dismiss() })
  }
}

private struct AddChoiceRow: View {
  let title: String
  let detail: String
  let systemImage: String
  /// Buttons that open another sheet draw their own chevron; navigation links get the system's.
  var opensSheet = false

  var body: some View {
    HStack(spacing: 14) {
      Image(systemName: systemImage)
        .font(.title2)
        .foregroundStyle(Color.palette.accent)
        .frame(minWidth: 32)
        .accessibilityHidden(true)
      VStack(alignment: .leading, spacing: 2) {
        Text(title).font(.body.weight(.medium)).foregroundStyle(Color.palette.textPrimary)
        Text(detail).font(.subheadline).foregroundStyle(Color.palette.textMuted)
      }
      if opensSheet {
        Spacer()
        Image(systemName: "chevron.forward")
          .font(.footnote.weight(.semibold))
          .foregroundStyle(Color.palette.textMuted)
          .accessibilityHidden(true)
      }
    }
    .padding(.vertical, 4)
    .contentShape(.rect)
    .accessibilityElement(children: .combine)
  }
}

/// The Add sheet opened on the Spend form (the Home Screen quick action "Add a spend"): full height
/// for the keypad, the medium height still a drag away, as when Spend is chosen from the + sheet.
struct AddSpendSheet: View {
  @State private var detent = PresentationDetent.large

  var body: some View {
    AddSheet(start: .spend).presentationDetents([.medium, .large], selection: $detent)
  }
}

/// Closes the whole sheet from a screen pushed inside it (where `dismiss` would only go back).
struct CloseMoneySheet {
  let action: @MainActor () -> Void
  init(_ action: @escaping @MainActor () -> Void) { self.action = action }
  @MainActor func callAsFunction() { action() }
}

extension EnvironmentValues {
  @Entry var closeMoneySheet: CloseMoneySheet? = nil
}

/// A calendar day picked with the system date picker, up to `latest`. The day is carried as
/// year/month/day in the phone's calendar both ways, so no time zone can move it.
struct LocalDayPicker: View {
  let title: String
  @Binding var day: LocalDate
  let latest: LocalDate

  var body: some View {
    DatePicker(title, selection: dateBinding, in: ...Self.date(latest), displayedComponents: .date)
  }

  private var dateBinding: Binding<Date> {
    Binding(
      get: { Self.date(day) },
      set: { date in
        let parts = Calendar.current.dateComponents([.year, .month, .day], from: date)
        if let year = parts.year, let month = parts.month, let dayOfMonth = parts.day,
          let picked = LocalDate(year: year, month: month, day: dayOfMonth)
        {
          day = picked
        }
      })
  }

  /// Noon of that day, safely inside it whatever the daylight-saving shift.
  static func date(_ day: LocalDate) -> Date {
    var parts = day.dateComponents
    parts.hour = 12
    return Calendar.current.date(from: parts) ?? .now
  }
}

#Preview("Add") {
  AddSheet()
    .environment(AppServices.preview())
    .environment(Router())
    .environment(UndoCenter())
}

#Preview("Add, dark, largest text") {
  AddSheet()
    .environment(AppServices.preview())
    .environment(Router())
    .environment(UndoCenter())
    .preferredColorScheme(.dark)
    .dynamicTypeSize(.accessibility5)
}

#Preview("Add a spend (quick action)") {
  AddSheet(start: .spend)
    .environment(AppServices.preview())
    .environment(Router())
    .environment(UndoCenter())
}
