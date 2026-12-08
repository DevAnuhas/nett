import NettKit
import SwiftUI

/// Settings → Start over, natively (owner, D9): the web's Start over section. What is deleted and
/// what is kept, in the server's words with the rows behind them; the first day Nett counts
/// afterwards (the first of this month until changed); then "Start over", which opens a
/// confirmation that states the consequence and works only once the web's phrase is typed. After
/// the reset the shell clears what this iPhone kept of the old ledger and setup starts again.
struct StartOverScreen: View {
  @Environment(ShellContext.self) private var shell
  @State private var model: StartOverModel?
  @State private var confirming = false

  var body: some View {
    Group {
      if let model {
        content(model)
      } else {
        ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
      }
    }
    .navigationTitle("Start over")
    .background(Color.palette.page)
    .task {
      if model == nil {
        let zone = shell.gate.profile.flatMap { TimeZone(identifier: $0.timeZone) } ?? .current
        model = StartOverModel(api: shell.services.api, timeZone: zone)
      }
      await model?.load()
    }
  }

  @ViewBuilder private func content(_ model: StartOverModel) -> some View {
    if let view = model.view {
      lists(model, view)
    } else if let error = model.loadError {
      ContentUnavailableView {
        Label("Start over", systemImage: "exclamationmark.triangle")
      } description: {
        Text(error)
      } actions: {
        Button {
          Task { await model.load() }
        } label: {
          WorkingLabel("Try again", systemImage: "arrow.clockwise")
        }
        .buttonStyle(.nettSecondary)
        .buttonWork(.working(when: model.isLoading))
      }
    } else {
      ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
    }
  }

  private func lists(_ model: StartOverModel, _ view: WorkspaceView) -> some View {
    List {
      Section {
        ForEach(view.deletes) { line in
          StartOverLineRow(label: line.label, summary: line.summary, systemImage: "trash")
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(StartOverModel.spoken(line))
        }
      } header: {
        Text("Deletes")
      }
      Section("Keeps") {
        ForEach(view.keeps) { line in
          StartOverLineRow(label: line.label, summary: nil, systemImage: "checkmark.circle")
        }
      }
      if model.isAvailable {
        StartOverDaySection(model: model)
      }
      Section {
        Button(role: .destructive) {
          confirming = true
        } label: {
          Label("Start over", systemImage: "arrow.counterclockwise")
        }
        .actionTone(.destructive)
        .disabled(!model.canAsk)
      } footer: {
        if view.isDemo { Text(StartOverModel.demoNote) }
      }
    }
    .listStyle(.insetGrouped)
    .scrollContentBackground(.hidden)
    .refreshable { await model.load() }
    .nettSheet(isPresented: $confirming, onDismiss: { model.cancel() }) {
      StartOverConfirmSheet(model: model) {
        confirming = false
        // Not tied to this screen: the shell's clean-up closes it on the way.
        Task { await shell.startedOver() }
      }
      .privacyCover(shell.lock)
    }
    .sensoryFeedback(.success, trigger: model.result)
  }
}

/// One line of the web's lists, and under a deleted line what it holds today ("1,204
/// transactions", the server's words). The rows are not things to tap: plain text with a muted icon.
private struct StartOverLineRow: View {
  let label: String
  let summary: String?
  let systemImage: String

  var body: some View {
    Label {
      VStack(alignment: .leading, spacing: 2) {
        Text(label).foregroundStyle(Color.palette.textPrimary)
        if let summary {
          // The normal text colour, as the web draws its counts: the muted colour is under 4.5:1 in
          // light mode.
          Text(summary)
            .font(.footnote)
            .monospacedDigit()
            .foregroundStyle(Color.palette.textPrimary)
        }
      }
    } icon: {
      Image(systemName: systemImage).foregroundStyle(Color.palette.textMuted)
    }
  }
}

/// The first day Nett counts after the reset: any day up to today, in the owner's time zone.
private struct StartOverDaySection: View {
  @Bindable var model: StartOverModel

  var body: some View {
    if let selection = model.selection, let today = model.today {
      Section {
        DatePicker(
          TrackFromText.pickerLabel,
          selection: Binding(
            get: { selection.noon(in: model.timeZone) },
            set: { model.selection = LocalDate(containing: $0, in: model.timeZone) }),
          in: ...today.noon(in: model.timeZone),
          displayedComponents: .date
        )
        .environment(\.timeZone, model.timeZone)
      } header: {
        Text("Then")
      } footer: {
        Text(TrackFromText.explanation)
      }
    }
  }
}

/// "Start over?": the consequence, the typed phrase, and the outcome-named destructive button. It
/// cannot be swiped away while the reset runs, so nobody walks away thinking they cancelled
/// something that went through (as the web's ConfirmSheet).
private struct StartOverConfirmSheet: View {
  @Bindable var model: StartOverModel
  let startedOver: () -> Void
  @Environment(\.dismiss) private var dismiss
  @FocusState private var typing: Bool

  var body: some View {
    NavigationStack {
      Form {
        Section {
          Text(model.consequence).foregroundStyle(Color.palette.textPrimary)
        }
        Section {
          TextField(model.phrase, text: $model.typed)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .submitLabel(.done)
            .focused($typing)
            .onSubmit { if model.canConfirm { confirm() } }
            .disabled(model.isResetting)
            .accessibilityLabel(model.phrasePrompt)
        } header: {
          Text("Type \(Text(model.phrase).bold()) to confirm").textCase(nil)
        } footer: {
          if let error = model.resetError { Text(error).foregroundStyle(Color.palette.danger) }
        }
        Section {
          Button(role: .destructive) {
            confirm()
          } label: {
            WorkingLabel(StartOverModel.confirmTitle, systemImage: "trash").frame(maxWidth: .infinity)
          }
          .actionTone(.destructive)
          .buttonStyle(.nettSecondary)
          .controlSize(.large)
          .buttonWork(.working(when: model.isResetting))
          .disabled(!model.canConfirm)
        }
      }
      .scrollContentBackground(.hidden)
      .background(Color.palette.page)
      .navigationTitle(StartOverModel.confirmQuestion)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Cancel") { dismiss() }.disabled(model.isResetting)
        }
      }
    }
    .interactiveDismissDisabled(model.isResetting)
    // Focus starts on the phrase, never on the action (the web's ConfirmSheet does the same).
    .onAppear { typing = true }
  }

  private func confirm() {
    Task { if await model.startOver() != nil { startedOver() } }
  }
}

#Preview("Start over") {
  let shell = ShellContext.preview()
  NavigationStack { StartOverScreen() }.shellEnvironment(shell).task { await shell.signInForPreview() }
}
#Preview("Start over, dark") {
  let shell = ShellContext.preview()
  NavigationStack { StartOverScreen() }.shellEnvironment(shell).task { await shell.signInForPreview() }
    .preferredColorScheme(.dark)
}
#Preview("Start over, large text") {
  let shell = ShellContext.preview()
  NavigationStack { StartOverScreen() }.shellEnvironment(shell).task { await shell.signInForPreview() }
    .dynamicTypeSize(.accessibility3)
}
#Preview("Start over, demo") {
  let api = MockNettAPI.preview()
  let shell = ShellContext.preview(api: api)
  NavigationStack { StartOverScreen() }.shellEnvironment(shell)
    .task {
      await api.setDemo(true)
      await shell.signInForPreview()
    }
}
