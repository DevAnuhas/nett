import NettKit
import SwiftUI

/// One import's result (the web's /import/<id>), pushed from the Import screen or a deep link.
/// `result` shows one already in hand (just imported) without fetching it again.
struct ImportResultScreen: View {
  let id: String
  var result: ImportResult? = nil
  var duplicate = false
  @Environment(AppServices.self) private var services
  @Environment(Router.self) private var router
  @Environment(\.dismiss) private var dismiss
  @State private var model: ImportResultModel?

  var body: some View {
    Group {
      switch model?.phase {
      case .loaded(let words)?:
        ImportResultContent(
          words: words,
          onQuestions: { router.open(.questions(focus: nil)) },
          onTransactions: { accountId in router.open(.account(id: accountId)) },
          onRetry: { router.open(.importFile) })
      case .notFound?:
        ContentUnavailableView {
          Label(ImportResultModel.notFoundTitle, systemImage: "doc.questionmark")
        } description: {
          Text(ImportResultModel.notFoundText)
        } actions: {
          Button("Back to Import") { dismiss() }.buttonStyle(.bordered)
        }
      case .failed(let message)?:
        ContentUnavailableView {
          Label("Couldn't load this import", systemImage: "exclamationmark.triangle")
        } description: {
          Text(message)
        } actions: {
          Button("Try again") { Task { await model?.load() } }.buttonStyle(.bordered)
        }
      case .loading?, nil:
        ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
      }
    }
    .background(Color.palette.page)
    .navigationTitle("Import result")
    .navigationBarTitleDisplayMode(.inline)
    .task {
      if model == nil {
        model = ImportResultModel(id: id, api: services.api, preloaded: result, duplicate: duplicate)
      }
      await model?.load()
    }
  }
}

/// The words of an import result as a list: the outcome, the numbers, what happened or why it was
/// held, and the next step. Shown by the result screen and the import sheet.
struct ImportResultContent: View {
  let words: ImportResultPresentation
  let onQuestions: () -> Void
  /// "See the transactions": the place's own screen.
  let onTransactions: (String) -> Void
  let onRetry: () -> Void

  var body: some View {
    List {
      if let banner = words.banner {
        Section {
          Label(banner, systemImage: "doc.on.doc").font(.subheadline)
        }
        .listRowBackground(Color.palette.card)
      }
      Section {
        VStack(alignment: .leading, spacing: 8) {
          Image(systemName: symbol)
            .font(.largeTitle)
            .foregroundStyle(colour)
            .accessibilityHidden(true)
          Text(words.title)
            .font(.title2.weight(.semibold))
            .accessibilityAddTraits(.isHeader)
          Text(words.lead).foregroundStyle(Color.palette.textMuted)
          if let context = words.context {
            Text(context).font(.subheadline).foregroundStyle(Color.palette.textMuted)
          }
          if let verifiedTo = words.verifiedTo {
            Label(verifiedTo, systemImage: "equal.circle.fill")
              .font(.subheadline.weight(.medium))
              .foregroundStyle(Color.palette.accent)
          }
        }
        .padding(.vertical, 4)
      }
      .listRowBackground(Color.palette.card)

      if let why = words.why {
        Section { Text(why) }.listRowBackground(Color.palette.card)
      }
      if !words.facts.isEmpty {
        Section {
          ForEach(Array(words.facts.enumerated()), id: \.offset) { _, fact in factRow(fact) }
        }
        .listRowBackground(Color.palette.card)
      }
      if !words.happened.isEmpty {
        Section("What happened") {
          ForEach(words.happened, id: \.text) { line in
            Label(line.text, systemImage: line.attention ? "exclamationmark.circle" : "checkmark")
              .foregroundStyle(line.attention ? Color.palette.warning : Color.palette.textPrimary)
          }
        }
        .listRowBackground(Color.palette.card)
      }
      if let nextStep = words.nextStep {
        Section("What to do") { Text(nextStep) }.listRowBackground(Color.palette.card)
      }
      if !words.readableFormats.isEmpty {
        Section("Files nett reads") {
          ForEach(words.readableFormats, id: \.self) { Text($0) }
        }
        .listRowBackground(Color.palette.card)
      }
      Section { actions }
        .listRowBackground(Color.clear)
        .listRowInsets(EdgeInsets(top: 4, leading: 0, bottom: 4, trailing: 0))
    }
    .listStyle(.insetGrouped)
    .scrollContentBackground(.hidden)
  }

  @ViewBuilder private func factRow(_ fact: ImportResultPresentation.Fact) -> some View {
    switch fact.value {
    case .money(let money):
      LabeledContent(fact.label) {
        MoneyText(money: money).fontWeight(fact.emphasis ? .semibold : .regular)
      }
    case .text(let text):
      if fact.label.isEmpty {
        Text(text).font(.subheadline)
      } else {
        LabeledContent(fact.label) { Text(text).font(.subheadline) }
      }
    }
  }

  /// One primary: answering questions after a reconcile, else importing again after a hold.
  @ViewBuilder private var actions: some View {
    VStack(spacing: 10) {
      if let questions = words.questionsLabel {
        Button(action: onQuestions) { Text(questions).frame(maxWidth: .infinity) }
          .buttonStyle(.borderedProminent)
          .controlSize(.large)
      }
      if words.tone == .reconciled, let accountId = words.accountId {
        Button { onTransactions(accountId) } label: {
          Text("See the transactions").frame(maxWidth: .infinity)
        }
        .buttonStyle(.bordered)
        .controlSize(.large)
      }
      if words.tone == .reconciled {
        Button(action: onRetry) { Text(words.retryLabel).frame(maxWidth: .infinity) }
          .buttonStyle(.bordered)
          .controlSize(.large)
      } else {
        Button(action: onRetry) { Text(words.retryLabel).frame(maxWidth: .infinity) }
          .buttonStyle(.borderedProminent)
          .controlSize(.large)
      }
    }
  }

  private var symbol: String {
    switch words.tone {
    case .reconciled: "checkmark.seal.fill"
    case .held: "exclamationmark.triangle.fill"
    case .failed: "doc.badge.ellipsis"
    }
  }

  private var colour: Color {
    switch words.tone {
    case .reconciled: Color.palette.moneyIn
    case .held, .failed: Color.palette.warning
    }
  }
}

#Preview("Reconciled") {
  NavigationStack {
    ImportResultScreen(id: SampleData.importStatus.imports.first?.importId ?? "")
  }
  .environment(AppServices.preview())
  .environment(Router())
  .environment(UndoCenter())
}

#Preview("Held, dark") {
  NavigationStack {
    ImportResultContent(
      words: ImportResultPresentation(
        ImportResult(
          importId: "i", status: .held, account: NamedRef(id: "a", name: "ComBank debit"), periodStart: "2026-11-01",
          periodEnd: "2026-11-30", difference: Money(minor: -30_000, currency: "LKR"),
          heldReason: .closingMismatch(
            .init(
              message: "", statementClosing: Money(minor: 9_985_000, currency: "LKR"),
              ledgerClosing: Money(minor: 10_015_000, currency: "LKR"), difference: Money(minor: -30_000, currency: "LKR"),
              suspects: ["Row 12: SAMPLE STORE"])), createdAt: SampleData.now),
        today: LocalDate("2026-12-03")!),
      onQuestions: {}, onTransactions: { _ in }, onRetry: {})
  }
  .preferredColorScheme(.dark)
}

#Preview("Not found, largest text") {
  NavigationStack { ImportResultScreen(id: "missing") }
    .environment(AppServices.preview())
    .environment(Router())
    .environment(UndoCenter())
    .dynamicTypeSize(.accessibility5)
}
