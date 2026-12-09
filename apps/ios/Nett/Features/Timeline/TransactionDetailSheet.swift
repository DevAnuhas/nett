import NettKit
import SwiftUI

/// A transaction's detail (the web's `?t=<id>` sheet), presented by the router at medium and large
/// detents. Linked transactions (refund of, fee for, ...) push inside the sheet.
struct TransactionDetailSheet: View {
  let id: String
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    NavigationStack {
      TransactionDetailView(id: id)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) {
            Button("Done") { dismiss() }
          }
        }
        .navigationDestination(for: LinkedTransaction.self) { link in
          TransactionDetailView(id: link.id)
        }
    }
    .presentationDragIndicator(.visible)
    .environment(\.closeMoneySheet, CloseMoneySheet { dismiss() })
  }
}

/// A link to another transaction, pushed inside the sheet.
struct LinkedTransaction: Hashable {
  let id: String
}

/// One transaction's detail with its actions; owns its view model.
struct TransactionDetailView: View {
  let id: String
  @Environment(AppServices.self) private var services
  @State private var model: TransactionDetailModel?

  var body: some View {
    Group {
      if let model {
        TransactionDetailContent(model: model)
      } else {
        ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
      }
    }
    .background(Color.palette.page)
    .task {
      if model == nil { model = TransactionDetailModel(id: id, api: services.api) }
      if model?.detail == nil { await model?.load() }
    }
  }
}

private struct TransactionDetailContent: View {
  @Bindable var model: TransactionDetailModel
  @Environment(Router.self) private var router
  @Environment(UndoCenter.self) private var undo
  @Environment(\.closeMoneySheet) private var close
  @State private var showsCategories = false
  @State private var confirmsVoid = false
  @State private var confirmsRuleUndo = false
  @State private var successes = 0
  /// What the last irreversible write did, shown at the top ("Rule removed. …").
  @State private var notice: String?
  /// The notice of what just happened (Voided, filed under…) takes focus, as the web's result rows
  /// do: the button that did it is gone (owner, 4 Dec 2026).
  @AccessibilityFocusState private var noticeFocused: Bool

  var body: some View {
    Group {
      switch model.phase {
      case .loading:
        ProgressView("Loading the transaction").frame(maxWidth: .infinity, maxHeight: .infinity)
      case .failed(let message):
        ContentUnavailableView {
          Label("Couldn't load this transaction", systemImage: "exclamationmark.triangle")
        } description: {
          Text(message)
        } actions: {
          Button("Try again") { Task { await model.load() } }.buttonStyle(.nettSecondary)
        }
      case .loaded:
        if let detail = model.detail { list(detail) }
      }
    }
    .navigationTitle(model.title)
    .navigationBarTitleDisplayMode(.inline)
    .toolbar {
      if let summary = model.shareSummary {
        ToolbarItem(placement: .primaryAction) {
          ShareLink(item: summary, subject: Text(model.title), preview: SharePreview(model.title)) {
            Label("Share", systemImage: "square.and.arrow.up")
          }
        }
      }
    }
    .nettSheet(isPresented: $showsCategories, onDismiss: { model.clearRefileCheck() }) {
      if let current = model.currentCategory {
        ChangeCategorySheet(model: model, current: current) { category in await fileUnder(category) }
      }
    }
    .confirmationDialog("Void this transaction?", isPresented: $confirmsVoid, titleVisibility: .visible) {
      Button("Void it", role: .destructive) {
        Task {
          if await model.voidTransaction() {
            successes += 1
            notice = "Voided. It no longer counts in your balances or spending."
          }
        }
      }
      Button("Keep it", role: .cancel) {}
    } message: {
      Text(model.voidConfirmation)
    }
    .confirmationDialog(
      model.ruleConfirmation?.title ?? "", isPresented: $confirmsRuleUndo, titleVisibility: .visible
    ) {
      Button(model.ruleConfirmation?.button ?? "Undo rule", role: .destructive) {
        Task {
          if let message = await model.undoRule() {
            successes += 1
            notice = message
          }
        }
      }
      Button("Keep it", role: .cancel) {}
    } message: {
      Text(model.ruleConfirmation?.message ?? "")
    }
    .alert(
      "That didn't work",
      isPresented: Binding(get: { model.actionError != nil }, set: { if !$0 { model.actionError = nil } })
    ) {
      Button("OK", role: .cancel) {}
    } message: {
      Text(model.actionError ?? "")
    }
    .sensoryFeedback(.success, trigger: successes)
    .onChange(of: notice) { _, notice in
      if notice != nil { noticeFocused = true }
    }
  }

  private func fileUnder(_ category: NamedRef) async -> Bool {
    guard let change = await model.changeCategory(to: category) else { return false }
    successes += 1
    Self.offerUndo(change, model: model, undo: undo)
    return true
  }

  /// "Filed as Groceries · Saved as a rule" with Undo for 8 s. Undo removes the rule and files the
  /// payment back; what is not back after a failure stays on screen with Try again.
  private static func offerUndo(
    _ change: TransactionDetailModel.CategoryChange, model: TransactionDetailModel, undo: UndoCenter
  ) {
    undo.show(change.message) { await runUndo(change, model: model, undo: undo) }
  }

  private static func runUndo(
    _ change: TransactionDetailModel.CategoryChange, model: TransactionDetailModel, undo: UndoCenter
  ) async {
    switch await model.undo(change) {
    case .undone(let announcement):
      if let announcement { AccessibilityNotification.Announcement(announcement).post() }
    case .failed(let remaining, let message):
      // UndoCenter clears its snackbar once this action returns: say it failed right after.
      Task { @MainActor in
        undo.show(message, actionLabel: "Try again") { await runUndo(remaining, model: model, undo: undo) }
      }
    }
  }

  // MARK: - Sections

  private func list(_ detail: TransactionDetail) -> some View {
    List {
      if let notice {
        Section {
          Label(notice, systemImage: "checkmark.circle")
            .font(.subheadline)
            .foregroundStyle(Color.palette.textPrimary)
            .accessibilityFocused($noticeFocused)
        }
        .listRowBackground(Color.palette.card)
      }
      header(detail)
      if let questionId = detail.questionId {
        Section {
          PrimaryButton("Answer the question", systemImage: "questionmark.bubble") {
            close?()
            router.open(.questions(focus: questionId))
          }
          .listRowBackground(Color.clear)
          .listRowInsets(EdgeInsets())
        }
      }
      if let note = detail.note, !note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
        Section("Note") { Text(note).listRowBackground(Color.palette.card) }
      }
      Section("Evidence") {
        if detail.evidence.isEmpty {
          Text("No evidence attached yet.").foregroundStyle(Color.palette.textMuted)
        } else {
          ForEach(detail.evidence) { evidence in
            EvidenceRow(evidence: evidence, today: model.today, timeZone: model.timeZone)
          }
        }
      }
      .listRowBackground(Color.palette.card)
      Section {
        ForEach(detail.lines) { line in LedgerLineRow(line: line, today: model.today) }
      } header: {
        Text("Ledger lines")
      } footer: {
        Label(TransactionText.balanceLabel(detail.lines), systemImage: "equal.circle")
      }
      .listRowBackground(Color.palette.card)
      if !detail.links.isEmpty || !detail.events.isEmpty {
        Section("Related") {
          ForEach(detail.links, id: \.self) { link in
            NavigationLink(value: LinkedTransaction(id: link.transactionId)) {
              LabeledContent(TransactionText.linkLabel(link.kind), value: link.description)
            }
          }
          ForEach(detail.events, id: \.self) { event in
            Text(TransactionText.eventText(event)).font(.subheadline)
          }
        }
        .listRowBackground(Color.palette.card)
      }
      if let rule = detail.rule {
        Section("Rule") {
          Text(rule.summary)
          Button(role: .destructive) {
            confirmsRuleUndo = true
          } label: {
            WorkingLabel("Undo rule", systemImage: "arrow.uturn.backward")
          }
          .actionTone(.destructive)
          .buttonWork(.working(when: model.work == .undoingRule))
          .disabled(model.work != nil)
        }
        .listRowBackground(Color.palette.card)
      }
      if model.canChangeCategory || model.canVoid {
        Section {
          if model.canChangeCategory {
            Button {
              showsCategories = true
            } label: {
              WorkingLabel("Change category", systemImage: "tag")
            }
            .buttonWork(.working(when: model.work == .changingCategory))
            .disabled(model.work != nil)
          }
          if model.canVoid {
            Button(role: .destructive) {
              confirmsVoid = true
            } label: {
              WorkingLabel("This never happened", systemImage: "xmark.circle")
            }
            .actionTone(.destructive)
            .buttonWork(.working(when: model.work == .voiding))
            .disabled(model.work != nil)
          }
        }
        .listRowBackground(Color.palette.card)
      }
    }
    .listStyle(.insetGrouped)
    .scrollContentBackground(.hidden)
    .refreshable { await model.load() }
  }

  private func header(_ detail: TransactionDetail) -> some View {
    Section {
      VStack(alignment: .leading, spacing: 8) {
        MoneyText(money: detail.amount, sign: .always, byDirection: true)
          .font(.system(.largeTitle, design: .rounded, weight: .semibold))
          .strikethrough(detail.state == .void)
        Text(model.title).font(.headline)
        if let subtitle = model.subtitle {
          Text(subtitle).font(.subheadline).foregroundStyle(Color.palette.textMuted)
        }
        if let recordedAs = model.recordedAs {
          Text(recordedAs).font(.footnote).foregroundStyle(Color.palette.textMuted)
        }
        if let charged = model.charged {
          Text(charged).font(.footnote).foregroundStyle(Color.palette.textMuted)
        }
        if let state = model.stateLine {
          HStack(spacing: 6) {
            TimelineStateMark(state: detail.state)
            Text(state.text).font(.subheadline.weight(.medium))
              .foregroundStyle(state.tone == .attention ? Color.palette.warning : Color.palette.textPrimary)
          }
          .accessibilityElement(children: .combine)
        }
        if detail.rule != nil {
          Label("Filed by a rule", systemImage: "wand.and.stars")
            .labelStyle(.inlineIcon)
            .font(.footnote)
            .foregroundStyle(Color.palette.textMuted)
        }
      }
      .padding(.vertical, 4)
      .listRowBackground(Color.palette.card)
    }
  }

}

/// One piece of evidence: what it is, when it arrived, and its content.
private struct EvidenceRow: View {
  let evidence: EvidenceView
  let today: LocalDate
  let timeZone: TimeZone

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      HStack(alignment: .firstTextBaseline) {
        Text(TransactionText.evidenceLabel(evidence.role)).font(.subheadline.weight(.semibold))
        Spacer()
        Text(TransactionText.evidenceWhen(evidence.role, createdAt: evidence.createdAt, today: today, timeZone: timeZone))
          .font(.caption)
          .foregroundStyle(Color.palette.textMuted)
      }
      content
      if let note = evidence.note, !note.isEmpty, evidence.role != .manual {
        Text(note).font(.subheadline)
      }
    }
    .padding(.vertical, 4)
  }

  @ViewBuilder private var content: some View {
    switch evidence.content {
    case .sms(let sms):
      VStack(alignment: .leading, spacing: 4) {
        Text(sms.sender)
          .font(.caption.weight(.semibold))
          .foregroundStyle(Color.palette.textMuted)
        Text(sms.text)
          .font(.callout)
          .padding(.horizontal, 12)
          .padding(.vertical, 8)
          .background(Color.palette.raised, in: .rect(cornerRadius: 16))
          .textSelection(.enabled)
        Text(TransactionText.receivedAt(sms.receivedAt, today: today, timeZone: timeZone))
          .font(.caption2)
          .foregroundStyle(Color.palette.textMuted)
      }
      .accessibilityElement(children: .combine)
    case .statementRow(let row):
      VStack(spacing: 6) {
        ForEach(TransactionText.statementRowFacts(row, today: today), id: \.label) { fact in
          LabeledContent(fact.label) {
            Text(fact.value).monospacedDigit().multilineTextAlignment(.trailing)
          }
          .font(.subheadline)
        }
      }
    case .receipt(let photo):
      if let photo, let url = URL(string: photo.url) {
        AsyncImage(url: url) { phase in
          switch phase {
          case .success(let image):
            image.resizable().scaledToFit()
              .clipShape(.rect(cornerRadius: 12))
              .accessibilityLabel("Receipt photo")
          case .failure:
            Label("The photo couldn't load. Pull down to try again.", systemImage: "photo")
              .font(.subheadline)
              .foregroundStyle(Color.palette.textMuted)
          default:
            ProgressView().frame(maxWidth: .infinity, minHeight: 120)
          }
        }
        .frame(maxHeight: 320)
      } else {
        Label("No photo", systemImage: "photo").foregroundStyle(Color.palette.textMuted)
      }
    case .manual:
      if let note = evidence.note, !note.isEmpty { Text(note).font(.subheadline) }
    case .agent, .other:
      EmptyView()
    }
  }
}

/// A ledger line: the place, its kind and clearing state, and the signed amount.
private struct LedgerLineRow: View {
  let line: LineView
  let today: LocalDate

  var body: some View {
    LabeledContent {
      MoneyText(money: line.amount, sign: .always)
    } label: {
      Text(line.accountName)
      Text(TransactionText.lineDetail(line, today: today))
    }
  }
}

/// Pick another category; the sheet says what filing there does (the rule it saves and what else
/// that files, `RefileText`) before "File as <category>", which is offered only once it has said
/// so. The detail offers Undo afterwards.
struct ChangeCategorySheet: View {
  let model: TransactionDetailModel
  let current: NamedRef
  /// Files the transaction; true when it worked (the sheet then closes).
  let file: (NamedRef) async -> Bool
  @Environment(\.dismiss) private var dismiss
  @State private var selection: NamedRef?
  @State private var search = ""

  private var filtered: [NamedRef] {
    let query = search.trimmingCharacters(in: .whitespaces)
    let choices = model.categoryChoices
    return query.isEmpty ? choices : choices.filter { $0.name.localizedCaseInsensitiveContains(query) }
  }

  var body: some View {
    NavigationStack {
      List {
        Section {
          ForEach(filtered) { category in
            Button {
              selection = category
            } label: {
              HStack {
                Text(category.name).foregroundStyle(Color.palette.textPrimary)
                Spacer()
                if selection?.id == category.id {
                  Image(systemName: "checkmark").foregroundStyle(Color.palette.accent)
                }
              }
              .contentShape(.rect)
            }
            .accessibilityAddTraits(selection?.id == category.id ? .isSelected : [])
          }
        } footer: {
          Text("Now filed as \(current.name).")
        }
        .listRowBackground(Color.palette.card)
      }
      .listStyle(.insetGrouped)
      .scrollContentBackground(.hidden)
      .background(Color.palette.page)
      .searchable(text: $search, prompt: "Search categories")
      .navigationTitle("Change category")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
      }
      .safeAreaInset(edge: .bottom) {
        VStack(alignment: .leading, spacing: 12) {
          if selection != nil, let consequence = model.refileConsequence {
            Text(consequence)
              .font(.footnote)
              .foregroundStyle(Color.palette.textMuted)
              .fixedSize(horizontal: false, vertical: true)
          }
          PrimaryButton(
            selection.map { "File as \($0.name)" } ?? "Pick a category",
            work: .working(when: model.work == .changingCategory)
          ) {
            guard let selection else { return }
            Task { if await file(selection) { dismiss() } }
          }
          .controlSize(.large)
          .disabled(selection.map { !model.canFile(as: $0) } ?? true)
        }
        .padding()
        .background(.bar)
      }
      .task(id: selection) {
        if let selection { await model.checkRefile(selection) }
      }
    }
  }
}

#Preview("Detail: card purchase") {
  TransactionDetailSheet(id: SampleData.transactionDetails.first { $0.merchant == "SAMPLE BAKERY" }?.id ?? "")
    .environment(AppServices.preview())
    .environment(Router())
    .environment(UndoCenter())
}

#Preview("Detail: cash with a receipt, dark") {
  TransactionDetailSheet(id: SampleData.transactionDetails.first { $0.description == "Vegetables at the market" }?.id ?? "")
    .environment(AppServices.preview())
    .environment(Router())
    .environment(UndoCenter())
    .preferredColorScheme(.dark)
}

#Preview("Detail: open question, largest text") {
  TransactionDetailSheet(id: SampleData.transactionDetails.first { $0.hasOpenQuestion }?.id ?? "")
    .environment(AppServices.preview())
    .environment(Router())
    .environment(UndoCenter())
    .dynamicTypeSize(.accessibility5)
}

#Preview("Change category") {
  let model = TransactionDetailModel(
    id: SampleData.transactionDetails.first { $0.merchant == "SAMPLE CAFE" && !$0.hasOpenQuestion }?.id ?? "",
    api: MockNettAPI.preview())
  ChangeCategorySheet(model: model, current: NamedRef(id: SampleData.Ids.eatingOut, name: "Eating out")) { _ in true }
    .task { await model.load() }
}
