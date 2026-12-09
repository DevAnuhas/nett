import NettKit
import SwiftUI

/// The Plan's forms. Each holds a NettKit draft, shows the refusal in words, and saves one section
/// with `setPlan` under an outcome-named button. The form is the preview of what is saved (trust
/// rule 2); removing a cap offers Undo instead.
struct PlanSheetView: View {
  let sheet: PlanSheet
  let model: PlanModel
  let removeCap: (PlanView.Cap) async -> Void

  var body: some View {
    switch sheet {
    case .savings: SavingsSheet(model: model)
    case .reserved: ReservedSheet(model: model)
    case .income(let income): IncomeSheet(income: income, model: model)
    case .cap(let cap): CapSheet(cap: cap, model: model, removeCap: removeCap)
    case .goal(let goal): GoalSheet(goal: goal, model: model)
    case .price(let holding): PriceSheet(holding: holding, model: model)
    case .project(let project): ProjectSheet(project: project, model: model)
    case .sharedBill(let bill): SharedBillSheet(bill: bill, model: model)
    }
  }
}

/// The text fields of the Plan's forms. A form binds each field it shows to the focus `PlanForm`
/// hands its content, and lists them in `fields`.
private enum PlanField: Hashable {
  case name, payer, percent, unit, quantity, deposit, price, pattern
}

/// The frame every Plan form shares: a `Form`, the refusal and the primary button at the bottom
/// (above the keyboard), the keyboard's Next and Done, Cancel, saving with progress, a success
/// haptic and a VoiceOver announcement. Each text field joins the chain with `chainedField` over the
/// same `fields`: Return walks the order Next does, and reads Done on the last.
private struct PlanForm<Content: View>: View {
  let title: String
  let primaryLabel: String
  let savedMessage: String
  let model: PlanModel
  /// The form's text fields as shown, in the order the keyboard's Next walks them.
  let fields: [PlanField]
  let validate: () -> Result<SetPlanInput, PlacesProblem>
  /// The form's sections, given the focus to bind their text fields to.
  @ViewBuilder let content: (FocusState<PlanField?>.Binding) -> Content
  @Environment(\.dismiss) private var dismiss
  @FocusState private var focus: PlanField?
  @State private var problem: String?
  @State private var saved = 0
  @State private var error: APIError?

  init(
    title: String, primaryLabel: String, savedMessage: String, model: PlanModel, fields: [PlanField] = [],
    validate: @escaping () -> Result<SetPlanInput, PlacesProblem>,
    @ViewBuilder content: @escaping (FocusState<PlanField?>.Binding) -> Content
  ) {
    self.title = title
    self.primaryLabel = primaryLabel
    self.savedMessage = savedMessage
    self.model = model
    self.fields = fields
    self.validate = validate
    self.content = content
  }

  var body: some View {
    NavigationStack {
      PaletteForm { content($focus) }
        .safeAreaInset(edge: .bottom) {
          PlacesSheetFooter(problem: problem, title: primaryLabel, working: model.isSaving) { Task { await submit() } }
        }
        .keyboardFieldBar($focus, order: fields)
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
        }
        .placesErrorAlert($error)
        .sensoryFeedback(.success, trigger: saved)
    }
    .interactiveDismissDisabled(model.isSaving)
  }

  private func submit() async {
    switch validate() {
    case .failure(let refused):
      problem = refused.message
    case .success(let input):
      problem = nil
      do throws(APIError) {
        try await model.save(input)
        saved += 1
        AccessibilityNotification.Announcement(savedMessage).post()
        dismiss()
      } catch {
        self.error = placesShown(error)
      }
    }
  }
}

/// A place picker over the plan's money places, with "Choose" for none.
private struct PlacePicker: View {
  let title: String
  let places: [AccountSummary]
  @Binding var selection: String?

  var body: some View {
    Picker(title, selection: $selection) {
      Text("Choose").tag(String?.none)
      ForEach(places) { Text($0.name).tag(Optional($0.id)) }
    }
  }
}

private struct SavingsSheet: View {
  let model: PlanModel
  @State private var draft: SavingsDraft

  init(model: PlanModel) {
    self.model = model
    _draft = State(
      initialValue: SavingsDraft(
        model.screen?.plan.savings ?? .init(mode: .none, value: 0, fromAccountId: nil, toAccountId: nil),
        currency: model.currency, decimalSeparator: DecimalText.currentSeparator))
  }

  var body: some View {
    let fields: [PlanField] = draft.mode == .percent ? [.percent] : []
    PlanForm(
      title: "Savings on payday", primaryLabel: draft.primaryLabel, savedMessage: SavingsDraft.savedMessage, model: model,
      fields: fields, validate: { draft.validate() }
    ) { focus in
      Section {
        Picker("Savings on payday", selection: $draft.mode) {
          Text("None").tag(SavingsMode.none)
          Text("Fixed amount").tag(SavingsMode.fixed)
          Text("Percent").tag(SavingsMode.percent)
        }
        .pickerStyle(.segmented)
      } footer: {
        Text("Nett proposes this transfer each payday; you confirm it.")
      }
      if draft.mode == .fixed {
        PlacesAmountRow(title: "Amount each payday", input: $draft.fixed)
      }
      if draft.mode == .percent {
        LabeledContent("Percent of each payday") {
          HStack(spacing: 2) {
            TextField("20", text: $draft.percentText)
              .keyboardType(.decimalPad)
              .multilineTextAlignment(.trailing)
              .monospacedDigit()
              .chainedField(focus, .percent, order: fields)
            Text("%")
          }
        }
      }
      if draft.mode != .none {
        Section {
          PlacePicker(title: "Move from", places: model.moneyPlaces, selection: $draft.fromAccountId)
          PlacePicker(title: "Move to", places: model.moneyPlaces, selection: $draft.toAccountId)
        }
      }
    }
  }
}

private struct ReservedSheet: View {
  let model: PlanModel
  @State private var draft: ReservedDraft

  init(model: PlanModel) {
    self.model = model
    _draft = State(initialValue: ReservedDraft(model.screen?.plan.reserved ?? .zero(model.currency)))
  }

  var body: some View {
    PlanForm(
      title: "Reserved each cycle", primaryLabel: draft.primaryLabel, savedMessage: ReservedDraft.savedMessage,
      model: model, validate: { draft.validate() }
    ) { _ in
      Section {
        PlacesAmountRow(title: "Reserved each cycle", input: $draft.amount, emptyText: "Nothing")
      } footer: {
        Text("Rent, school fees and other bills. Set aside on payday, before Safe to spend.")
      }
    }
  }
}

private struct IncomeSheet: View {
  let model: PlanModel
  @State private var draft: IncomeDraft

  init(income: PlanView.IncomeProfile?, model: PlanModel) {
    self.model = model
    _draft = State(initialValue: IncomeDraft(income, currency: model.currency))
  }

  var body: some View {
    let fields: [PlanField] = [.name, .payer]
    PlanForm(
      title: draft.accountId == nil ? "Add income" : "Edit income", primaryLabel: draft.primaryLabel,
      savedMessage: draft.savedMessage, model: model, fields: fields, validate: { draft.validate() }
    ) { focus in
      Section("Name") {
        TextField("Name", text: $draft.name, prompt: Text("Salary"))
          .chainedField(focus, .name, order: fields)
      }
      Section {
        Toggle("Salary", isOn: $draft.isSalary)
      } footer: {
        Text("A salary starts a pay cycle when it lands.")
      }
      Section {
        TextField("Payer on the statement", text: $draft.payerPattern, prompt: Text("SAMPLE EMPLOYER"))
          .textInputAutocapitalization(.characters)
          .autocorrectionDisabled()
          .chainedField(focus, .payer, order: fields)
      } header: {
        Text("Payer on the statement")
      } footer: {
        Text("Optional. Part of the statement description, so Nett knows it when it lands.")
      }
      Section {
        PlacesAmountRow(
          title: "Expected amount", input: $draft.expected, emptyText: "Varies", onOpen: { focus.wrappedValue = nil })
        Picker("Expected day", selection: $draft.expectedDay) {
          Text("Varies").tag(Int?.none)
          ForEach(1...31, id: \.self) { Text("The \(PlacesFormat.ordinal($0))").tag(Optional($0)) }
        }
      }
    }
  }
}

private struct CapSheet: View {
  let cap: PlanView.Cap?
  let model: PlanModel
  let removeCap: (PlanView.Cap) async -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var draft: CapDraft

  init(cap: PlanView.Cap?, model: PlanModel, removeCap: @escaping (PlanView.Cap) async -> Void) {
    self.cap = cap
    self.model = model
    self.removeCap = removeCap
    _draft = State(initialValue: CapDraft(existing: cap, currency: model.currency))
  }

  var body: some View {
    let name = cap?.name ?? model.categories.first { $0.id == draft.categoryId }?.name
    PlanForm(
      title: cap.map { "Cap for \($0.name)" } ?? "Add a cap", primaryLabel: draft.primaryLabel(categoryName: name),
      savedMessage: CapDraft.savedMessage, model: model, validate: { draft.validate() }
    ) { _ in
      Section {
        if let cap {
          LabeledContent("Category", value: cap.name)
        } else {
          Picker("Category", selection: $draft.categoryId) {
            Text("Choose").tag(String?.none)
            ForEach(model.uncappedCategories) { Text($0.name).tag(Optional($0.id)) }
          }
        }
        PlacesAmountRow(title: "Cap per cycle", input: $draft.amount)
      } footer: {
        Text("A limit per pay cycle for one category. Only capped categories get a bar.")
      }
      if let cap {
        Section {
          Button("Remove cap", role: .destructive) {
            dismiss()
            Task { await removeCap(cap) }
          }
          .actionTone(.destructive)
          .frame(minHeight: 44)
        } footer: {
          Text("You can undo this for a few seconds after.")
        }
      }
    }
  }
}

private struct GoalSheet: View {
  let model: PlanModel
  @State private var draft: GoalDraft

  init(goal: GoalView?, model: PlanModel) {
    self.model = model
    _draft = State(
      initialValue: GoalDraft(
        goal, currency: model.currency, today: model.today, decimalSeparator: DecimalText.currentSeparator))
  }

  var body: some View {
    // Unit → How many → Deposit share (per unit); Return on the unit goes on to How many.
    let fields: [PlanField] = draft.mode == .fixed ? [.name, .deposit] : [.name, .unit, .quantity, .deposit]
    PlanForm(
      title: draft.id == nil ? "Add a goal" : "Edit goal", primaryLabel: draft.primaryLabel, savedMessage: draft.savedMessage,
      model: model, fields: fields, validate: { draft.validate() }
    ) { focus in
      Section("Goal name") {
        TextField("Goal name", text: $draft.name, prompt: Text("Land in Kandy"))
          .chainedField(focus, .name, order: fields)
      }
      Section {
        Picker("Target", selection: $draft.mode) {
          Text("A fixed amount").tag(GoalTargetMode.fixed)
          Text("Price per unit").tag(GoalTargetMode.perUnit)
        }
        .pickerStyle(.segmented)
        if draft.mode == .fixed {
          PlacesAmountRow(title: "Target amount", input: $draft.target, onOpen: { focus.wrappedValue = nil })
        } else {
          TextField("Unit", text: $draft.unitLabel, prompt: Text("Unit, like perch"))
            .chainedField(focus, .unit, order: fields)
          TextField("How many", text: $draft.quantityText, prompt: Text("How many, like 15"))
            .keyboardType(.decimalPad)
            .chainedField(focus, .quantity, order: fields)
          PlacesAmountRow(title: "Price per unit", input: $draft.unitPrice, onOpen: { focus.wrappedValue = nil })
        }
      } header: {
        Text("Target")
      } footer: {
        if draft.mode == .perUnit {
          VStack(alignment: .leading, spacing: 4) {
            if let summary = draft.perUnitSummary { Text(summary).monospacedDigit() }
            Text("The target moves with the price: update it when the price changes.")
          }
        }
      }
      Section {
        LabeledContent("Deposit share") {
          HStack(spacing: 2) {
            TextField("Optional", text: $draft.depositText)
              .keyboardType(.decimalPad)
              .multilineTextAlignment(.trailing)
              .chainedField(focus, .deposit, order: fields)
            Text("%")
          }
        }
      } footer: {
        Text("Saving for a deposit only? Enter it, like 25. The target becomes that share of the price.")
      }
      Section {
        Toggle("Target date", isOn: $draft.hasTargetDate)
        if draft.hasTargetDate {
          DatePicker("Reach it by", selection: PlacesDates.binding($draft.targetDate), displayedComponents: .date)
        }
      } footer: {
        Text("Nett says whether your saving rate gets you there in time.")
      }
    }
  }
}

private struct PriceSheet: View {
  let holding: HoldingView
  let model: PlanModel
  @State private var draft: PriceDraft

  init(holding: HoldingView, model: PlanModel) {
    self.holding = holding
    self.model = model
    _draft = State(
      initialValue: PriceDraft(
        holdingId: holding.id, holdingName: holding.name, currency: holding.value.currency,
        decimalSeparator: DecimalText.currentSeparator))
  }

  var body: some View {
    let fields: [PlanField] = [.price]
    PlanForm(
      title: "Price for \(holding.name)", primaryLabel: draft.primaryLabel, savedMessage: PriceDraft.savedMessage,
      model: model, fields: fields, validate: { draft.validate(today: model.today) }
    ) { focus in
      Section {
        TextField(
          "Price per unit", text: $draft.text,
          prompt: Text(DecimalText.localized("35.4554", decimalSeparator: draft.decimalSeparator)))
          .keyboardType(.decimalPad)
          .monospacedDigit()
          .chainedField(focus, .price, order: fields)
      } header: {
        Text("Price per unit")
      } footer: {
        Text("Up to six decimals, as the fund publishes it. Your agent can also set this for you.")
      }
    }
  }
}

private struct ProjectSheet: View {
  let model: PlanModel
  @State private var draft: ProjectDraft

  init(project: PlanView.Project?, model: PlanModel) {
    self.model = model
    _draft = State(initialValue: ProjectDraft(project, currency: model.currency))
  }

  var body: some View {
    let fields: [PlanField] = [.name]
    PlanForm(
      title: draft.id == nil ? "Add a project" : "Edit project", primaryLabel: draft.primaryLabel,
      savedMessage: draft.savedMessage, model: model, fields: fields, validate: { draft.validate() }
    ) { focus in
      Section {
        TextField("Project name", text: $draft.name, prompt: Text("Roof repair"))
          .chainedField(focus, .name, order: fields)
      } header: {
        Text("Project name")
      } footer: {
        Text("Its spending is tracked apart from your daily money.")
      }
      Section {
        PlacesAmountRow(
          title: "Budget (optional)", input: $draft.budget, emptyText: "No budget", onOpen: { focus.wrappedValue = nil })
        if draft.id != nil {
          Picker("Status", selection: $draft.status) {
            Text("Active").tag(ProjectStatus.active)
            Text("Done").tag(ProjectStatus.done)
            Text("Archived").tag(ProjectStatus.archived)
          }
        }
      }
    }
  }
}

private struct SharedBillSheet: View {
  let model: PlanModel
  @State private var draft: SharedBillDraft

  init(bill: PlanView.SharedBill?, model: PlanModel) {
    self.model = model
    _draft = State(initialValue: SharedBillDraft(bill, people: model.people))
  }

  var body: some View {
    let people = model.people
    let fields: [PlanField] = [.name, .pattern]
    PlanForm(
      title: draft.id == nil ? "Add a shared bill" : "Edit shared bill", primaryLabel: draft.primaryLabel,
      savedMessage: draft.savedMessage, model: model, fields: fields, validate: { draft.validate(people: people) }
    ) { focus in
      Section("Name") {
        TextField("Name", text: $draft.name, prompt: Text("Home internet"))
          .chainedField(focus, .name, order: fields)
      }
      Section {
        TextField("Matches description containing", text: $draft.pattern, prompt: Text("SAMPLE TELCO"))
          .textInputAutocapitalization(.characters)
          .autocorrectionDisabled()
          .chainedField(focus, .pattern, order: fields)
      } header: {
        Text("Matches description containing")
      } footer: {
        Text("As it appears in the SMS or on the statement.")
      }
      Section {
        Picker("My share category", selection: $draft.categoryId) {
          Text("Choose").tag(String?.none)
          ForEach(model.categories) { Text($0.name).tag(Optional($0.id)) }
        }
      }
      Section {
        Stepper(value: $draft.myWeight, in: 0...SharedBillDraft.maxWeight) {
          LabeledContent("Your share", value: "\(draft.myWeight)")
        }
        ForEach(people) { person in
          Stepper(value: weight(person.id), in: 0...SharedBillDraft.maxWeight) {
            LabeledContent("\(person.name)'s share", value: "\(draft.weights[person.id] ?? 0)")
          }
        }
      } header: {
        Text("Split")
      } footer: {
        Text("1 each splits evenly. 0 leaves someone out.")
      }
    }
  }

  private func weight(_ personId: String) -> Binding<Int> {
    Binding(get: { draft.weights[personId] ?? 0 }, set: { draft.weights[personId] = $0 })
  }
}
