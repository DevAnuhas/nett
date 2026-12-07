import NettKit
import SwiftUI

/// Settings → Delete account, natively (D-107): the web's Delete account section. Everything that
/// goes, in the server's words; what else happens and the gentler choice (Start over); the privacy
/// page's deletion section; then "Delete account", which opens a confirmation that states the
/// consequence and works only once the web's phrase is typed. Once the server says the account is
/// gone, the gate lets go of it on this iPhone and says it is deleted; when the deletion is refused
/// for an ended session (probably the account having gone), it signs out locally and says that.
struct DeleteAccountScreen: View {
  @Environment(ShellContext.self) private var shell
  @State private var model: DeleteAccountModel?
  @State private var session: SessionIdentity?
  @State private var confirming = false

  var body: some View {
    Group {
      if let model {
        content(model)
      } else {
        ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
      }
    }
    .navigationTitle("Delete account")
    .background(Color.palette.page)
    .task {
      guard let owner = await shell.gate.activeSession() else { return }
      if model == nil {
        session = owner
        model = DeleteAccountModel(api: shell.services.api)
      }
      if let model { await load(model) }
    }
  }

  @ViewBuilder private func content(_ model: DeleteAccountModel) -> some View {
    if let view = model.view {
      list(model, view)
    } else if let error = model.loadError {
      ContentUnavailableView {
        Label("Delete account", systemImage: "exclamationmark.triangle")
      } description: {
        Text(error)
      } actions: {
        Button {
          Task { await load(model) }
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

  private func list(_ model: DeleteAccountModel, _ view: AccountDeletionView) -> some View {
    List {
      Section {
        ForEach(view.deletes, id: \.self) { line in
          Label {
            Text(line).foregroundStyle(Color.palette.textPrimary)
          } icon: {
            Image(systemName: "trash").foregroundStyle(Color.palette.textMuted)
          }
        }
      } header: {
        Text(DeleteAccountModel.heading).textCase(nil)
      } footer: {
        Text(DeleteAccountModel.explanation)
      }
      Section {
        Link(destination: LegalLinks.privacyDeletion(webURL: shell.services.config.webURL)) {
          Label(DeleteAccountModel.moreTitle, systemImage: "arrow.up.right.square")
        }
      }
      Section {
        Button(role: .destructive) {
          confirming = true
        } label: {
          Label("Delete account", systemImage: "person.crop.circle.badge.xmark")
        }
        .actionTone(.destructive)
        .disabled(!model.canAsk)
      } footer: {
        if view.isDemo { Text(DeleteAccountModel.demoNote) }
      }
    }
    .listStyle(.insetGrouped)
    .scrollContentBackground(.hidden)
    .refreshable { await load(model) }
    .nettSheet(isPresented: $confirming, onDismiss: { model.cancel() }) {
      DeleteAccountConfirmSheet(model: model, session: session) { context, end in
        confirming = false
        // Not tied to this screen: leaving the tabs closes it on the way.
        Task { await shell.gate.accountDeletionEnded(end, context: context) }
      }
      .privacyCover(shell.lock)
    }
  }

  private func load(_ model: DeleteAccountModel) async {
    guard let session else { return }
    await SessionIdentity.$required.withValue(session) { await model.load() }
  }
}

/// "Delete your Nett account?": the consequence, the typed phrase, and the outcome-named destructive
/// button, which reads "Try again" once trying again is what helps. It cannot be swiped away while
/// the deletion runs, so nobody walks away thinking they cancelled something that went through
/// (as the web's ConfirmSheet). A deletion that did not finish says what is gone and what is still
/// here, in the server's words (the web's).
private struct DeleteAccountConfirmSheet: View {
  @Bindable var model: DeleteAccountModel
  /// Who was signed in when the sheet opened: the account the deletion is for.
  let session: SessionIdentity?
  let ended: (_ context: AccountDeletionContext, _ end: DeleteAccountEnd) -> Void
  @Environment(ShellContext.self) private var shell
  @Environment(\.dismiss) private var dismiss
  @FocusState private var typing: Bool

  var body: some View {
    NavigationStack {
      Form {
        Section {
          Text(DeleteAccountModel.consequence).foregroundStyle(Color.palette.textPrimary)
        }
        if let problem = model.problem {
          Section {
            Label {
              VStack(alignment: .leading, spacing: 4) {
                Text(problem.title).font(.headline).foregroundStyle(Color.palette.textPrimary)
                Text(problem.message).foregroundStyle(Color.palette.textPrimary)
              }
            } icon: {
              Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(Color.palette.danger)
            }
            .accessibilityElement(children: .combine)
          }
        }
        Section {
          TextField(model.phrase, text: $model.typed)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .submitLabel(.done)
            .focused($typing)
            .onSubmit { if model.canConfirm { confirm() } }
            .disabled(model.isDeleting)
            .accessibilityLabel(model.phrasePrompt)
        } header: {
          Text("Type \(Text(model.phrase).bold()) to confirm").textCase(nil)
        }
        Section {
          Button(role: .destructive) {
            confirm()
          } label: {
            WorkingLabel(model.confirmLabel, systemImage: "trash", sizingTitle: DeleteAccountModel.confirmTitle)
              .frame(maxWidth: .infinity)
          }
          .actionTone(.destructive)
          .buttonStyle(.nettSecondary)
          .controlSize(.large)
          .buttonWork(.working(when: model.isDeleting))
          .disabled(!model.canConfirm || session == nil)
        }
      }
      .scrollContentBackground(.hidden)
      .background(Color.palette.page)
      .navigationTitle(DeleteAccountModel.confirmQuestion)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Cancel") { dismiss() }.disabled(model.isDeleting)
        }
      }
    }
    .interactiveDismissDisabled(model.isDeleting)
    // Focus starts on the phrase, never on the action (the web's ConfirmSheet does the same).
    .onAppear { typing = true }
    .sensoryFeedback(.warning, trigger: model.problem) { _, new in new != nil }
  }

  private func confirm() {
    guard let session else { return }
    Task {
      guard let context = await shell.gate.deletionContext(session: session) else { return }
      // A deletion can take a minute: if Nett goes to the background meanwhile, iOS gives it time
      // to hear the answer instead of suspending the request.
      let result = await SessionIdentity.$required.withValue(session) {
        await BackgroundTime.run(named: "Delete account", { await model.delete() })
      }
      if let result { ended(context, result) }
    }
  }
}

#Preview("Delete account") {
  let shell = ShellContext.preview()
  NavigationStack { DeleteAccountScreen() }.shellEnvironment(shell).task { await shell.signInForPreview() }
}
#Preview("Delete account, dark") {
  let shell = ShellContext.preview()
  NavigationStack { DeleteAccountScreen() }.shellEnvironment(shell).task { await shell.signInForPreview() }
    .preferredColorScheme(.dark)
}
#Preview("Delete account, large text") {
  let shell = ShellContext.preview()
  NavigationStack { DeleteAccountScreen() }.shellEnvironment(shell).task { await shell.signInForPreview() }
    .dynamicTypeSize(.accessibility3)
}
#Preview("Delete account, demo") {
  let api = MockNettAPI.preview()
  let shell = ShellContext.preview(api: api)
  NavigationStack { DeleteAccountScreen() }.shellEnvironment(shell)
    .task {
      await api.setDemo(true)
      await shell.signInForPreview()
    }
}
#Preview("Delete account, stopped") {
  let api = MockNettAPI.preview()
  let shell = ShellContext.preview(api: api)
  NavigationStack { DeleteAccountScreen() }.shellEnvironment(shell)
    .task {
      await api.scriptDeletion([.stopped(at: .files, words: MockNettAPI.stoppedWords(at: .files))])
      await shell.signInForPreview()
    }
}
