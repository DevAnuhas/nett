import NettKit
import SwiftUI

/// Spending (web `/spending`): the current cycle by default, This month or two dates from a menu,
/// grouped by category, merchant, project or day, every group largest first with its cap, and
/// projects kept apart. A category row opens the Timeline filtered to that category (a chip says so).
struct SpendingScreen: View {
  @Environment(AppServices.self) private var services

  init() {}

  var body: some View {
    SpendingContent(api: services.api)
  }
}

private struct SpendingContent: View {
  @State private var model: SpendingModel
  @Environment(Router.self) private var router
  @State private var period: SpendingPeriod = .cycle
  @State private var groupBy: SpendingGroupBy = .category
  @State private var choosingDates = false

  private struct Shown: Hashable {
    let period: SpendingPeriod
    let groupBy: SpendingGroupBy
  }

  init(api: any NettAPI) {
    _model = State(initialValue: SpendingModel(api: api))
  }

  var body: some View {
    PaletteList {
      Section {
        Picker("Group by", selection: $groupBy) {
          ForEach(SpendingGroupBy.allCases, id: \.self) { Text(SpendingModel.label($0)).tag($0) }
        }
        .pickerStyle(.segmented)
        .listRowBackground(Color.clear)
        .listRowInsets(EdgeInsets())
      }
      if let report = model.report {
        if let problem = model.refreshProblem {
          // The report below stays; this says it could not be brought up to date, and why.
          Section {
            VStack(alignment: .leading, spacing: 8) {
              Label(problem, systemImage: "wifi.exclamationmark")
                .font(.subheadline)
                .foregroundStyle(Color.palette.textMuted)
              RetryButton { await model.load() }
            }
          }
        }
        Section {
          NameAmountRow {
            Text(model.totalTitle).foregroundStyle(Color.palette.textMuted)
            if let text = model.periodText {
              Text(text).font(.subheadline).foregroundStyle(Color.palette.textMuted)
            }
          } amount: {
            if model.isSwitching {
              // The figures under it are the last period's or grouping's until this one lands.
              ProgressView().accessibilityLabel("Loading spending")
            } else {
              MoneyText(money: report.total).font(.title.weight(.semibold))
            }
          }
          .accessibilityElement(children: .combine)
        }
        if model.rows.isEmpty {
          Section {
            ContentUnavailableView(
              "Nothing spent in this period", systemImage: "cart",
              description: Text("Purchases appear here as your SMS alerts and statements arrive."))
          }
        } else {
          Section {
            ForEach(model.rows) { row in
              if model.groupBy == .category {
                PlacesRowButton {
                  router.open(.timelineFiltered(TimelineScope(.category, id: row.id, name: row.label)))
                } label: {
                  SpendingRowView(row: row)
                }
                .accessibilityHint("Shows its payments in Timeline")
              } else {
                SpendingRowView(row: row)
              }
            }
          }
        }
        if model.showsProjectsApart {
          Section {
            ForEach(model.projects) { project in
              NameAmountRow {
                Text(project.name)
                if let budget = project.budget {
                  AmountSentence("Budget \(budget.formatted)").font(.subheadline).foregroundStyle(Color.palette.textMuted)
                }
              } amount: {
                MoneyText(money: project.spent)
              }
              .accessibilityElement(children: .combine)
            }
            // The web's words (`project-totals.tsx`): parity wins over a clearer-sounding variant.
            Button("By project") { groupBy = .project }
              .frame(minHeight: 44)
          } header: {
            Text("Projects, kept separate")
          } footer: {
            Text("Not counted in the totals above or in Safe to spend.")
          }
        }
      }
    }
    .overlay {
      if model.report == nil {
        if let error = model.loadError {
          PlacesLoadFailed(error: error) { await model.load() }
        } else {
          ProgressView("Loading spending")
        }
      }
    }
    .navigationTitle("Spending")
    .toolbar {
      ToolbarItem(placement: .primaryAction) {
        Menu {
          Picker("Period", selection: $period) {
            Text(SpendingPeriod.cycle.label).tag(SpendingPeriod.cycle)
            Text(SpendingPeriod.month.label).tag(SpendingPeriod.month)
            if case .dates = period { Text(datesLabel).tag(period) }
          }
          Button("Choose dates…", systemImage: "calendar") { choosingDates = true }
        } label: {
          Label(periodLabel, systemImage: "calendar")
            .labelStyle(.titleAndIcon)
        }
        .accessibilityLabel("Period, \(periodLabel)")
      }
    }
    .nettSheet(isPresented: $choosingDates) {
      DatesSheet(today: model.today) { from, to in period = .dates(from: from, to: to) }
    }
    .task(id: Shown(period: period, groupBy: groupBy)) {
      await model.show(period: period, groupBy: groupBy)
    }
    .refreshable { await model.load() }
  }

  private var periodLabel: String {
    if case .dates = period { return datesLabel }
    return period.label
  }

  private var datesLabel: String {
    guard let range = period.range(today: model.today) else { return period.label }
    return PlacesFormat.period(from: range.from.description, to: range.to.description, today: model.today)
  }
}

/// A group: name, total, payments, and a cap bar only when it has a cap (web `SpendingRows`).
private struct SpendingRowView: View {
  let row: CycleSummary.Row

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      NameAmountRow {
        Text(row.label)
      } amount: {
        MoneyText(money: row.total)
      }
      Text(row.countText).font(.subheadline).foregroundStyle(Color.palette.textMuted)
      if let cap = row.cap {
        ProgressView(value: Double(cap.percent), total: 100)
          .tint(cap.over ? Color.palette.warning : Color.palette.accent)
          .accessibilityHidden(true)
        AmountSentence(cap.text)
          .font(.subheadline)
          .fontWeight(cap.over ? .semibold : .regular)
          .foregroundStyle(cap.over ? Color.palette.warning : Color.palette.textMuted)
      }
    }
    .padding(.vertical, 4)
    .accessibilityElement(children: .combine)
  }
}

/// Two dates for the report, in either order.
private struct DatesSheet: View {
  let today: LocalDate
  let choose: (LocalDate, LocalDate) -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var from: LocalDate
  @State private var to: LocalDate

  init(today: LocalDate, choose: @escaping (LocalDate, LocalDate) -> Void) {
    self.today = today
    self.choose = choose
    _from = State(initialValue: LocalDate(year: today.year, month: today.month, day: 1) ?? today)
    _to = State(initialValue: today)
  }

  var body: some View {
    NavigationStack {
      PaletteForm {
        DatePicker("From", selection: PlacesDates.binding($from), displayedComponents: .date)
        DatePicker("To", selection: PlacesDates.binding($to), displayedComponents: .date)
      }
      .safeAreaInset(edge: .bottom) {
        PlacesSheetFooter(problem: nil, title: "Show \(PlacesFormat.period(from: min(from, to).description, to: max(from, to).description, today: today))") {
          choose(from, to)
          dismiss()
        }
      }
      .navigationTitle("Choose dates")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
      }
    }
  }
}

#Preview("Spending") {
  NavigationStack { SpendingScreen() }.placesPreview()
}

#Preview("Spending, dark") {
  NavigationStack { SpendingScreen() }.placesPreview().preferredColorScheme(.dark)
}

#Preview("Spending, largest text") {
  NavigationStack { SpendingScreen() }.placesPreview().dynamicTypeSize(.accessibility5)
}
