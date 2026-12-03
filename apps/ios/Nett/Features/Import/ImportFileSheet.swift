import NettKit
import SwiftUI
import UniformTypeIdentifiers

/// Import a statement (Add → Import statement, Import → Import a statement, or a file opened in
/// nett from Files or Mail): pick a CSV / XLSX / XLS / TXT file, optionally say which account it
/// is, then "Import statement" → the result in place: "Reconciled to the cent" or "Held: … doesn't
/// add up", with a success or warning haptic.
///
/// The shell presents it for `.importFile`, and as `ImportFileSheet(fileURL:)` for a file opened in
/// nett (`onOpenURL` with a file URL): the file is read and shown, never uploaded until the tap.
struct ImportFileSheet: View {
  var fileURL: URL? = nil
  /// Opened from an account's screen: the account the statement is for, chosen already.
  var accountId: String? = nil
  @Environment(AppServices.self) private var services
  @Environment(\.dismiss) private var dismiss
  @State private var model: StatementImportModel?

  var body: some View {
    NavigationStack {
      Group {
        if let model {
          ImportFileContent(model: model)
        } else {
          ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
        }
      }
      .background(Color.palette.page)
      .navigationTitle("Import a statement")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(model?.result == nil ? "Cancel" : "Done") { dismiss() }
            .disabled(model?.isImporting == true)
        }
      }
    }
    .environment(\.closeMoneySheet, CloseMoneySheet { dismiss() })
    .interactiveDismissDisabled(model?.isImporting == true)
    .task {
      guard model == nil else { return }
      let model = StatementImportModel(api: services.api, accountId: accountId)
      self.model = model
      if let fileURL {
        model.choose(fileURL)
        StatementFile.removeInboxCopy(
          fileURL, documents: FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first)
      }
      await model.loadOptions()
    }
  }
}

private struct ImportFileContent: View {
  @Bindable var model: StatementImportModel
  @Environment(Router.self) private var router
  @Environment(\.closeMoneySheet) private var close
  @State private var showsPicker = false

  private static let allowedTypes = StatementFile.typeIdentifiers.compactMap { UTType($0) }

  var body: some View {
    Group {
      if let words = model.presentation {
        ImportResultContent(
          words: words,
          onQuestions: { leave(to: .questions(focus: nil)) },
          onTransactions: { accountId in leave(to: .account(id: accountId)) },
          onRetry: {
            model.reset()
            showsPicker = true
          })
      } else {
        chooser
      }
    }
    .fileImporter(isPresented: $showsPicker, allowedContentTypes: Self.allowedTypes, allowsMultipleSelection: false) {
      result in
      switch result {
      case .success(let urls): if let url = urls.first { model.choose(url) }
      case .failure: model.chooseFailed(.unreadable)
      }
    }
    .sensoryFeedback(trigger: model.presentation) { _, words in
      guard let words else { return nil }
      return words.isSuccess ? .success : .warning
    }
  }

  /// Closes the sheet, then goes where the result points.
  private func leave(to route: AppRoute) {
    close?()
    router.open(route)
  }

  private var chooser: some View {
    Form {
      Section {
        Text(
          "Download the statement from your bank's internet banking and pick it here. nett checks that every row adds up, confirms your SMS estimates, and verifies the balance to the cent. If anything is off, nothing changes and you see exactly why."
        )
        .font(.subheadline)
        .foregroundStyle(Color.palette.textMuted)
      }
      .listRowBackground(Color.palette.card)

      Section {
        if let file = model.file {
          LabeledContent {
            Text(file.sizeText).monospacedDigit()
          } label: {
            Label(file.name, systemImage: "doc.text")
          }
          .accessibilityElement(children: .combine)
          Button {
            showsPicker = true
          } label: {
            Label("Choose another file", systemImage: "folder")
          }
          .disabled(model.isImporting)
        } else {
          Label("No file chosen yet", systemImage: "doc")
            .foregroundStyle(Color.palette.textMuted)
        }
      } footer: {
        Text("ComBank CSV or Sampath XLSX, up to 5 MB. One account per file.")
      }
      .listRowBackground(Color.palette.card)

      if let error = model.fileError {
        Section {
          VStack(alignment: .leading, spacing: 4) {
            Text(StatementFileError.title).font(.headline)
            Text(error.message).font(.subheadline)
          }
          .foregroundStyle(Color.palette.warning)
          .accessibilityElement(children: .combine)
        }
        .listRowBackground(Color.palette.card)
      }

      if model.file != nil, !model.accountOptions.isEmpty {
        Section {
          Picker("Account", selection: $model.accountHintId) {
            Text("Work it out from the file").tag(String?.none)
            ForEach(model.accountOptions) { Text($0.name).tag(Optional($0.id)) }
          }
          .disabled(model.isImporting)
        } footer: {
          Text("Only needed when the file doesn't name the account.")
        }
        .listRowBackground(Color.palette.card)
      }

      if model.isImporting {
        Section {
          VStack(alignment: .leading, spacing: 8) {
            ProgressView().progressViewStyle(.linear).accessibilityLabel("Importing the statement")
            Text(StatementImportModel.workingText).font(.subheadline).foregroundStyle(Color.palette.textMuted)
          }
        }
        .listRowBackground(Color.palette.card)
      }

      if let error = model.importError {
        Section {
          Label(error, systemImage: "exclamationmark.triangle").foregroundStyle(Color.palette.warning)
        }
        .listRowBackground(Color.palette.card)
      }
    }
    .scrollContentBackground(.hidden)
    .safeAreaInset(edge: .bottom) {
      if model.file != nil {
        Button {
          Task { await model.importStatement() }
        } label: {
          HStack {
            if model.isImporting { ProgressView() }
            Text(StatementImportModel.primaryLabel)
          }
          .frame(maxWidth: .infinity)
        }
        .buttonStyle(.borderedProminent)
        .controlSize(.large)
        .disabled(!model.canImport)
        .padding()
        .background(.bar)
      } else {
        Button {
          showsPicker = true
        } label: {
          Text("Choose a file").frame(maxWidth: .infinity)
        }
        .buttonStyle(.borderedProminent)
        .controlSize(.large)
        .padding()
        .background(.bar)
      }
    }
  }
}

#Preview("Import a statement") {
  ImportFileSheet()
    .environment(AppServices.preview())
    .environment(Router())
    .environment(UndoCenter())
}

#Preview("Import a statement, dark, largest text") {
  ImportFileSheet()
    .environment(AppServices.preview())
    .environment(Router())
    .environment(UndoCenter())
    .preferredColorScheme(.dark)
    .dynamicTypeSize(.accessibility5)
}
