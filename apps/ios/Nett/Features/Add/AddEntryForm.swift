import NettKit
import SwiftUI

/// Spend or Money in: keypad, description, place, category or income source, date, and an
/// optional person, split and project. One primary button names the outcome ("Add Rs 850.00
/// spend"); after saving, the sheet closes and the snackbar offers Undo for 8 seconds.
struct AddEntryForm: View {
  let direction: MoneyDirection
  @Environment(AppServices.self) private var services
  @State private var model: AddEntryModel?

  var body: some View {
    Group {
      if let model {
        AddEntryFormContent(model: model)
      } else {
        ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
      }
    }
    .background(Color.palette.page)
    .navigationTitle(direction == .out ? "Spend" : "Money in")
    .navigationBarTitleDisplayMode(.inline)
    .task {
      if model == nil { model = AddEntryModel(direction: direction, api: services.api) }
      // First time, and again after a load that was cancelled when the form went away.
      if let model, model.phase == .loading { await model.load() }
    }
  }
}

private struct AddEntryFormContent: View {
  @Bindable var model: AddEntryModel
  @Environment(UndoCenter.self) private var undo
  @Environment(\.closeMoneySheet) private var close
  @State private var saved = 0

  private var isSpend: Bool { model.direction == .out }

  var body: some View {
    switch model.phase {
    case .loading:
      ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
    case .failed(let message):
      ContentUnavailableView {
        Label("Couldn't load your places", systemImage: "exclamationmark.triangle")
      } description: {
        Text(message)
      } actions: {
        Button("Try again") { Task { await model.load() } }.buttonStyle(.bordered)
      }
    case .ready:
      form
    }
  }

  private var form: some View {
    Form {
      Section {
        AmountKeypad(input: $model.amount, title: isSpend ? "Amount spent" : "Amount received")
          .padding(.vertical, 8)
      }
      .listRowBackground(Color.clear)

      Section {
        TextField("What for", text: $model.description, prompt: Text(isSpend ? "Lunch" : "Salary"))
          .textInputAutocapitalization(.sentences)
        Picker(isSpend ? "Paid from" : "Paid into", selection: $model.accountId) {
          if model.accountId == nil { Text("Choose").tag(String?.none) }
          ForEach(model.options.places) { place in Text(place.name).tag(Optional(place.id)) }
        }
        if model.asksCategory {
          Picker(model.personId == nil ? "Category" : "Your share", selection: $model.categoryId) {
            Text("Ask me later").tag(String?.none)
            ForEach(model.options.categories) { Text($0.name).tag(Optional($0.id)) }
          }
        }
        if model.asksIncomeSource {
          Picker("From", selection: $model.incomeSourceId) {
            Text("Ask me later").tag(String?.none)
            ForEach(model.options.incomeSources) { Text($0.name).tag(Optional($0.id)) }
          }
        }
        LocalDayPicker(title: "Date", day: $model.date, latest: model.today)
      }
      .listRowBackground(Color.palette.card)

      Section {
        Picker("Person", selection: $model.personId) {
          Text("No one").tag(String?.none)
          ForEach(model.options.people) { Text($0.name).tag(Optional($0.id)) }
        }
        if isSpend, let person = model.person {
          Toggle("Split it equally with \(person.name)", isOn: $model.splitsWithPerson)
        }
        if !model.options.projects.isEmpty {
          Picker("Project", selection: $model.projectId) {
            Text("None").tag(String?.none)
            ForEach(model.options.projects) { Text($0.name).tag(Optional($0.id)) }
          }
        }
      } header: {
        Text("Optional")
      } footer: {
        if let personLine { Text(personLine) }
      }
      .listRowBackground(Color.palette.card)
    }
    .scrollContentBackground(.hidden)
    .scrollDismissesKeyboard(.interactively)
    .safeAreaInset(edge: .bottom) { primaryBar }
    .alert(
      "Not added",
      isPresented: Binding(get: { model.saveError != nil }, set: { if !$0 { model.saveError = nil } })
    ) {
      Button("OK", role: .cancel) {}
    } message: {
      Text(model.saveError ?? "")
    }
    .sensoryFeedback(.success, trigger: saved)
  }

  /// What the person choice means, in words.
  private var personLine: String? {
    guard let person = model.person else { return nil }
    if !isSpend { return "\(person.name) paid you back." }
    return model.splitsWithPerson ? "You and \(person.name) each pay half." : "\(person.name) owes you all of it."
  }

  private var primaryBar: some View {
    VStack(spacing: 6) {
      if let problem = model.problem, model.amount.minor > 0 {
        Text(problem).font(.footnote).foregroundStyle(Color.palette.textMuted)
      }
      Button {
        Task { await save() }
      } label: {
        HStack {
          if model.isSaving { ProgressView() }
          Text(model.primaryLabel).monospacedDigit().speakingAmounts(of: model.primaryLabel)
        }
        .frame(maxWidth: .infinity)
      }
      .buttonStyle(.borderedProminent)
      .controlSize(.large)
      .disabled(!model.canSave)
    }
    .padding()
    .background(.bar)
  }

  private func save() async {
    guard let added = await model.save() else { return }
    saved += 1
    offerUndo(added)
    close?()
  }

  private func offerUndo(_ added: AddEntryModel.Added) {
    let model = model
    let undo = undo
    undo.show(added.message) {
      guard !(await model.undo(added)) else { return }
      let reason = model.saveError ?? ""
      model.saveError = nil
      // UndoCenter clears its snackbar once this action returns: say it failed right after.
      Task { @MainActor in
        undo.show("Couldn't undo that. \(reason)", actionLabel: "Try again") { _ = await model.undo(added) }
      }
    }
  }
}

#Preview("Spend") {
  NavigationStack { AddEntryForm(direction: .out) }
    .environment(AppServices.preview())
    .environment(Router())
    .environment(UndoCenter())
}

#Preview("Money in, dark") {
  NavigationStack { AddEntryForm(direction: .in) }
    .environment(AppServices.preview())
    .environment(Router())
    .environment(UndoCenter())
    .preferredColorScheme(.dark)
}

#Preview("Spend, largest text") {
  NavigationStack { AddEntryForm(direction: .out) }
    .environment(AppServices.preview())
    .environment(Router())
    .environment(UndoCenter())
    .dynamicTypeSize(.accessibility5)
}
