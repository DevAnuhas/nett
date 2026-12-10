import NettKit
import SwiftUI

/// Plan (web `/plan`): how payday is shared out, the limits you set, and what you are saving for.
/// Payday and savings, reserved, income, category caps, goals, holdings, projects and shared bills,
/// each edited in a form saved with `setPlan` under an outcome-named button; plus this payday's
/// savings decision when the cycle proposes a transfer. (`PlanScreen` is NettKit's model.)
struct PlanningScreen: View {
  @Environment(AppServices.self) private var services

  init() {}

  var body: some View {
    PlanContent(api: services.api)
  }
}

/// Which form is open.
enum PlanSheet: Identifiable {
  case savings
  case reserved
  case income(PlanView.IncomeProfile?)
  case cap(PlanView.Cap?)
  case goal(GoalView?)
  case price(HoldingView)
  case project(PlanView.Project?)
  case sharedBill(PlanView.SharedBill?)

  var id: String {
    switch self {
    case .savings: "savings"
    case .reserved: "reserved"
    case .income(let income): "income-\(income?.id ?? "new")"
    case .cap(let cap): "cap-\(cap?.id ?? "new")"
    case .goal(let goal): "goal-\(goal?.id ?? "new")"
    case .price(let holding): "price-\(holding.id)"
    case .project(let project): "project-\(project?.id ?? "new")"
    case .sharedBill(let bill): "bill-\(bill?.id ?? "new")"
    }
  }
}

private struct PlanContent: View {
  @Environment(UndoCenter.self) private var undoCenter
  @Environment(\.recurringCharges) private var recurring
  @Environment(\.previewReveal) private var reveal
  @State private var model: PlanModel
  @State private var sheet: PlanSheet?
  @State private var confirming: SavingsDecision?
  @State private var deciding = false
  @State private var decided = 0
  /// After This payday is decided its section goes: focus moves to the next one's heading.
  @AccessibilityFocusState private var paydayHeadingFocused: Bool
  @State private var removedCaps = 0
  @State private var error: APIError?

  init(api: any NettAPI) {
    _model = State(initialValue: PlanModel(api: api))
  }

  var body: some View {
    ScrollViewReader { proxy in
      list
        .task(id: model.screen != nil) {
          // Debug preview only (the screen tour): the payday card's start at the top, or its end just
          // above the tab bar, once Plan has read.
          guard let reveal, reveal.anchor == PreviewRoute.planPaydayAnchor, model.screen != nil else { return }
          try? await Task.sleep(for: .milliseconds(400))
          proxy.scrollTo(reveal.anchor, anchor: reveal.showsEnd ? .bottom : .top)
        }
    }
    .overlay {
      if model.screen == nil {
        if let error = model.loadError {
          PlacesLoadFailed(error: error) { await refreshPlan() }
        } else {
          ProgressView("Loading your plan")
        }
      }
    }
    .navigationTitle("Plan")
    .nettSheet(item: $sheet) { sheet in
      PlanSheetView(sheet: sheet, model: model) { cap in await removeCap(cap) }
    }
    .confirmationDialog(
      confirming == .skip ? "Skip savings this payday?" : model.savingsProposal?.confirmLabel ?? "Move to savings?",
      isPresented: Binding(get: { confirming != nil }, set: { if !$0 { confirming = nil } }),
      titleVisibility: .visible, presenting: confirming
    ) { decision in
      // Moving money into savings is a good action: never red (UI1). Skipping stays destructive.
      Button(
        decision == .skip ? "Skip this payday" : model.savingsProposal?.confirmLabel ?? "Move to savings",
        role: PlanWording.SavingsProposal.isDestructive(decision) ? .destructive : nil
      ) {
        Task { await decide(decision) }
      }
      Button("Not now", role: .cancel) {}
    } message: { decision in
      Text(decision == .skip ? (model.savingsProposal?.skipMessage ?? "") : (model.savingsProposal?.confirmMessage ?? ""))
    }
    .placesErrorAlert($error)
    .sensoryFeedback(.success, trigger: decided)
    .sensoryFeedback(.success, trigger: removedCaps)
    .task { await refreshPlan() }
    .refreshable { await refreshPlan() }
  }

  private func refreshPlan() async {
    async let recurringRefresh: Void = recurring?.load() ?? ()
    await model.load()
    await recurringRefresh
  }

  private var list: some View {
    PaletteList {
      if let screen = model.screen {
        Section {
          Text("How payday is shared out, the limits you set, and what you are saving for.")
            .font(.subheadline)
            .foregroundStyle(Color.palette.textMuted)
        }
        if let proposal = model.savingsProposal { decisionSection(proposal) }
        paydaySection(screen.plan)
        capsSection(screen.plan.caps)
        if let recurring, !recurring.confirmed.isEmpty {
          ConfirmedRecurringSection(model: recurring, today: LocalDate(containing: .now, in: .current))
        }
        goalsSection(screen.goals)
        holdingsSection(screen.holdings)
        projectsSection(screen.plan.projects)
        sharedBillsSection(screen.plan.sharedBills)
      }
    }
  }

  // MARK: Sections

  /// One row, as a question card is: the sentence and its two buttons, no hairlines between them.
  private func decisionSection(_ proposal: PlanWording.SavingsProposal) -> some View {
    Section {
      VStack(alignment: .leading, spacing: 12) {
        AmountSentence(proposal.sentence)
        PrimaryButton(proposal.confirmLabel, work: .working(when: deciding)) { confirming = .confirm }
        Button {
          confirming = .skip
        } label: {
          Text(proposal.skipLabel).frame(maxWidth: .infinity, minHeight: 44)
        }
        .buttonStyle(.nettSecondary)
        .disabled(deciding)
      }
      .padding(.vertical, 4)
      .id(PreviewRoute.planPaydayAnchor)
    } header: {
      Text("This payday")
    }
  }

  private func paydaySection(_ plan: PlanView) -> some View {
    Section {
      ForEach(plan.incomeProfiles) { income in
        PlacesRowButton {
          sheet = .income(income)
        } label: {
          VStack(alignment: .leading, spacing: 2) {
            Text(income.name)
            AmountSentence(PlanWording.incomeLine(income)).font(.subheadline).foregroundStyle(Color.palette.textMuted)
          }
        }
        .accessibilityHint("Edits \(income.name)")
      }
      PlacesRowButton {
        sheet = .savings
      } label: {
        VStack(alignment: .leading, spacing: 2) {
          Text("Savings")
          AmountSentence(model.savingsSentence ?? "").font(.subheadline).foregroundStyle(Color.palette.textMuted)
        }
      }
      PlacesRowButton {
        sheet = .reserved
      } label: {
        VStack(alignment: .leading, spacing: 2) {
          NameAmountRow {
            Text("Reserved each cycle")
          } amount: {
            MoneyText(money: plan.reserved)
          }
          Text("Bills paid from the pool before Safe to spend.").font(.subheadline).foregroundStyle(Color.palette.textMuted)
        }
      }
      Button("Add income", systemImage: "plus.circle") { sheet = .income(nil) }
        .frame(minHeight: 44)
    } header: {
      Text("Payday and savings").accessibilityFocused($paydayHeadingFocused)
    }
  }

  private func capsSection(_ caps: [PlanView.Cap]) -> some View {
    Section {
      if caps.isEmpty {
        Text("No caps. Add one for a category you want to keep an eye on.").foregroundStyle(Color.palette.textMuted)
      }
      ForEach(caps) { cap in
        PlacesRowButton {
          sheet = .cap(cap)
        } label: {
          CapRow(cap: cap)
        }
        .swipeActions(edge: .trailing) {
          Button("Remove", role: .destructive) { Task { await removeCap(cap) } }
        }
        .accessibilityAction(named: "Remove cap") { Task { await removeCap(cap) } }
      }
      Button("Add cap", systemImage: "plus.circle") { sheet = .cap(nil) }
        .frame(minHeight: 44)
    } header: {
      Text("Category caps")
    } footer: {
      Text("A limit per pay cycle, only on the categories you choose.")
    }
  }

  private func goalsSection(_ goals: [GoalView]) -> some View {
    Section {
      if goals.isEmpty {
        Text("No goals yet. A goal shows when you will reach it at your real saving rate.")
          .foregroundStyle(Color.palette.textMuted)
      }
      ForEach(goals) { goal in
        PlacesRowButton {
          sheet = .goal(goal)
        } label: {
          GoalRow(goal: goal, today: model.today)
        }
        .accessibilityHint("Edits \(goal.name)")
      }
      Button("Add goal", systemImage: "plus.circle") { sheet = .goal(nil) }
        .frame(minHeight: 44)
    } header: {
      Text("Goals")
    }
  }

  private func holdingsSection(_ holdings: [HoldingView]) -> some View {
    Section {
      if holdings.isEmpty {
        Text("No holdings. Money-market funds, fixed deposits and assets appear here.")
          .foregroundStyle(Color.palette.textMuted)
      }
      ForEach(holdings) { holding in
        VStack(alignment: .leading, spacing: 6) {
          HoldingRow(holding: holding, today: model.today)
          if holding.kind == .mmf {
            Button("Update price") { sheet = .price(holding) }
              .buttonStyle(.nettSecondary)
              .frame(minHeight: 44)
          }
        }
      }
    } header: {
      Text("Holdings")
    }
  }

  private func projectsSection(_ projects: [PlanView.Project]) -> some View {
    Section {
      if projects.isEmpty {
        Text("No projects. Use one for a renovation or a wedding so it does not eat into Safe to spend.")
          .foregroundStyle(Color.palette.textMuted)
      }
      ForEach(projects) { project in
        PlacesRowButton {
          sheet = .project(project)
        } label: {
          NameAmountRow {
            Text(project.name)
            AmountSentence(PlanWording.budgetLine(project) + (project.status == .active ? "" : " · \(projectStatus(project.status))"))
              .font(.subheadline)
              .foregroundStyle(Color.palette.textMuted)
          } amount: {
            MoneyText(money: project.spent)
          }
          .accessibilityElement(children: .combine)
        }
      }
      Button("Add project", systemImage: "plus.circle") { sheet = .project(nil) }
        .frame(minHeight: 44)
    } header: {
      Text("Projects")
    } footer: {
      Text("Project spending is kept out of personal spending and Safe to spend.")
    }
  }

  private func sharedBillsSection(_ bills: [PlanView.SharedBill]) -> some View {
    Section {
      if bills.isEmpty {
        Text("No shared bills. Add one and Nett splits it every time, with who owes what.")
          .foregroundStyle(Color.palette.textMuted)
      }
      ForEach(bills) { bill in
        PlacesRowButton {
          sheet = .sharedBill(bill)
        } label: {
          VStack(alignment: .leading, spacing: 2) {
            Text(bill.name)
            Text(PlanWording.sharedBillSplit(bill, names: model.names)).font(.subheadline).foregroundStyle(Color.palette.textMuted)
            Text(PlanWording.usedLine(bill.hitCount)).font(.footnote).foregroundStyle(Color.palette.textMuted)
          }
          .accessibilityElement(children: .combine)
        }
      }
      Button("Add shared bill", systemImage: "plus.circle") { sheet = .sharedBill(nil) }
        .frame(minHeight: 44)
    } header: {
      Text("Shared bills")
    } footer: {
      Text("Split automatically every time it appears.")
    }
  }

  // MARK: Actions

  private func decide(_ decision: SavingsDecision) async {
    deciding = true
    defer { deciding = false }
    do throws(APIError) {
      try await model.decide(decision)
      decided += 1
      // The section is gone: focus moves to the next one (owner, 4 Dec 2026). The outcome is still
      // said, at a priority the focus move does not cut off.
      paydayHeadingFocused = true
      var outcome = AttributedString(decision == .confirm ? "Savings transfer recorded" : "Skipped this payday")
      outcome.accessibilitySpeechAnnouncementPriority = .high
      AccessibilityNotification.Announcement(outcome).post()
    } catch {
      self.error = placesShown(error)
    }
  }

  /// Removing a cap is reversible: Undo sets it again (8 s).
  private func removeCap(_ cap: PlanView.Cap) async {
    do throws(APIError) {
      try await model.save(CapDraft.removal(cap))
      removedCaps += 1
      let model = self.model
      undoCenter.placesOffer(CapDraft.removedMessage(cap)) { () async throws(APIError) in
        try await model.save(CapDraft.restore(cap))
      }
    } catch {
      self.error = placesShown(error)
    }
  }

  private func projectStatus(_ status: ProjectStatus) -> String {
    switch status {
    case .done: "Done"
    case .archived: "Archived"
    default: "Active"
    }
  }
}

/// A cap: name, spent, a bar, and "Of a Rs 40,000.00 cap" (amber when over, never red).
private struct CapRow: View {
  let cap: PlanView.Cap

  var body: some View {
    let use = SpendingModel.capUse(spent: cap.spent, cap: cap.cap)
    VStack(alignment: .leading, spacing: 6) {
      NameAmountRow {
        Text(cap.name)
      } amount: {
        MoneyText(money: cap.spent)
      }
      if let use {
        ProgressView(value: Double(use.percent), total: 100)
          .tint(use.over ? Color.palette.warning : Color.palette.accent)
          .accessibilityHidden(true)
        AmountSentence(use.text)
          .font(.subheadline)
          .fontWeight(use.over ? .semibold : .regular)
          .foregroundStyle(use.over ? Color.palette.warning : Color.palette.textMuted)
      }
    }
    .accessibilityElement(children: .combine)
  }
}

/// A goal: saved of target, progress, the per-unit line, the projected-date sentence and chips.
private struct GoalRow: View {
  let goal: GoalView
  let today: LocalDate

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      Text(goal.name).font(.headline)
      // One sentence, so it wraps between its words; the two amounts stay whole.
      AmountSentence("\(goal.saved.formatted) of \(goal.target.formatted)")
        .font(.subheadline)
        .foregroundStyle(Color.palette.textMuted)
      ProgressView(value: PlanWording.progress(goal.progressBps))
        .tint(Color.palette.accent)
        .accessibilityLabel("\(goal.name) progress")
        .accessibilityValue(PlanWording.formatBps(goal.progressBps))
      if let unit = PlanWording.goalUnitLine(goal) {
        Text(unit).font(.subheadline).foregroundStyle(Color.palette.textMuted)
      }
      AmountSentence(goal.explanation).font(.subheadline)
      PlacesChips(chips: PlanWording.goalChips(goal, today: today))
    }
    .padding(.vertical, 4)
    .accessibilityElement(children: .combine)
  }
}

/// A holding: value, what it is, its gain, a stale price and when it matures.
private struct HoldingRow: View {
  let holding: HoldingView
  let today: LocalDate

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      // The value beside the name and the gain under it, both whole; the detail under the name.
      NameAmountRow {
        Text(holding.name)
        AmountSentence(holding.detail).font(.subheadline).foregroundStyle(Color.palette.textMuted)
      } amount: {
        MoneyText(money: holding.value).fontWeight(.semibold)
        MoneyText(money: holding.gain, sign: .always, byDirection: true).font(.subheadline)
          .accessibilityLabel("Gain \(MoneyFormatter.spokenDescription(holding.gain, sign: .always))")
      }
      PlacesChips(chips: PlanWording.holdingChips(holding, today: today))
    }
    .padding(.vertical, 4)
    .accessibilityElement(children: .combine)
  }
}

#Preview("Plan") {
  NavigationStack { PlanningScreen() }.placesPreview()
}

#Preview("Plan, dark") {
  NavigationStack { PlanningScreen() }.placesPreview().preferredColorScheme(.dark)
}

#Preview("Plan, largest text") {
  NavigationStack { PlanningScreen() }.placesPreview().dynamicTypeSize(.accessibility5)
}
